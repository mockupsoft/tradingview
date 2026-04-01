import { fetchLastMonth1h, fetchLastMonth4h } from "./binance";
import { serializeBars1h, serializeBarsApex } from "./barsSnapshot";
import { DATA_SOURCE_BINANCE_SPOT, ENGINE_VERSION } from "./constants";
import { assessDataQuality } from "./data-quality";
import {
  findDataSnapshotByHash,
  findStrategyVersionByHash,
  getDb,
  insertDataSnapshot,
  insertRun,
  insertStrategyVersion,
} from "./db";
import { computeAndPersistRunIntelligence } from "./run-intelligence";
import { runSimpleEmaBacktest } from "./engine/simpleEma";
import { runApexV16Backtest } from "./engine/apexV16/run";
import { hashJson } from "./hash";
import { defaultApexV16Config } from "./engine/apexV16/config";
import { defaultSimpleEmaConfig } from "./strategy-defaults";
import type {
  ApexV16Config,
  RunManifest,
  SimpleEmaConfig,
  StrategyConfig,
} from "./types";
import type { z } from "zod";
import { postRunBodySchema } from "./validation";

export type PostRunInput = z.infer<typeof postRunBodySchema>;

function resolveStrategyConfig(
  input: PostRunInput,
): { engine: "simple_ema_v1" | "apex_v16"; config: StrategyConfig } {
  const raw = (input.config ?? {}) as Record<string, unknown>;
  const t = raw.type as string | undefined;
  const useSimple =
    input.engine === "simple_ema_v1" || t === "simple_ema_v1";

  if (useSimple) {
    const cfg: SimpleEmaConfig = {
      ...defaultSimpleEmaConfig(),
      ...(raw as Partial<SimpleEmaConfig>),
      type: "simple_ema_v1",
    };
    return { engine: "simple_ema_v1", config: cfg };
  }

  const cfg: ApexV16Config = {
    ...defaultApexV16Config(),
    ...(raw as Partial<ApexV16Config>),
    type: "apex_v16",
  };
  return { engine: "apex_v16", config: cfg };
}

export async function executeRun(input: PostRunInput) {
  const symbol = input.symbol.toUpperCase();
  const strategyName = input.strategyName ?? "APEX_v16";
  const strict = input.strictDataQuality !== false;
  const strictFull = input.strictDataQualityFull === true;

  const { engine, config } = resolveStrategyConfig(input);

  const candles1h = await fetchLastMonth1h(symbol);
  const quality1h = assessDataQuality(candles1h, { strictFull });
  let candles4h: import("./types").Candle[] | undefined;
  let quality4h = null;

  if (engine === "apex_v16") {
    candles4h = await fetchLastMonth4h(symbol);
    quality4h = assessDataQuality(candles4h, { minBars: 40, strictFull });
    if (!quality1h.ok || !quality4h.ok) {
      if (strict) {
        return {
          ok: false as const,
          error: "data_quality",
          quality: { h1: quality1h, h4: quality4h },
        };
      }
    }
  } else if (!quality1h.ok && strict) {
    return {
      ok: false as const,
      error: "data_quality",
      quality: { h1: quality1h },
    };
  }

  const barsPayload =
    engine === "apex_v16" && candles4h
      ? { candles1h, candles4h }
      : { candles1h };
  const barsHash = hashJson(barsPayload);
  const barsJson =
    engine === "apex_v16" && candles4h
      ? serializeBarsApex(candles1h, candles4h)
      : serializeBars1h(candles1h);

  let dataSnapshotId = findDataSnapshotByHash(barsHash)?.id;
  if (!dataSnapshotId) {
    dataSnapshotId = crypto.randomUUID();
    const rangeEnd = quality1h.rangeEndMs;
    const rangeStart = quality1h.rangeStartMs;
    insertDataSnapshot({
      id: dataSnapshotId,
      symbol,
      interval: "1h",
      rangeStartMs: rangeStart,
      rangeEndMs: rangeEnd,
      source: DATA_SOURCE_BINANCE_SPOT,
      barsHash,
      rowCount: quality1h.rowCount,
      qualityJson: JSON.stringify({
        h1: quality1h,
        h4: quality4h,
      }),
      barsJson,
    });
  }

  const configHash = hashJson(config);
  let strategyVersionId = findStrategyVersionByHash(configHash)?.id;
  if (!strategyVersionId) {
    strategyVersionId = crypto.randomUUID();
    insertStrategyVersion({
      id: strategyVersionId,
      name: strategyName,
      configJson: JSON.stringify(config),
      configHash,
      createdAt: Date.now(),
    });
  }

  const manifest: RunManifest = {
    engineVersion: ENGINE_VERSION,
    configHash,
    dataHash: barsHash,
    symbol,
    interval: "1h",
    rangeStartMs: quality1h.rangeStartMs,
    rangeEndMs: quality1h.rangeEndMs,
    dataSource: DATA_SOURCE_BINANCE_SPOT,
    strategyName,
    strategyType: config.type,
  };

  const runId = crypto.randomUUID();
  const createdAt = Date.now();

  try {
    let result: import("./types").BacktestResult;
    if (engine === "simple_ema_v1") {
      result = runSimpleEmaBacktest(candles1h, config as SimpleEmaConfig);
    } else {
      if (!candles4h?.length) {
        throw new Error("APEX motoru için 4H mum gerekli.");
      }
      result = runApexV16Backtest(
        candles1h,
        candles4h,
        config as ApexV16Config,
      );
    }

    insertRun({
      id: runId,
      strategyVersionId,
      dataSnapshotId,
      engineVersion: ENGINE_VERSION,
      status: "ok",
      metricsJson: JSON.stringify(result.metrics),
      tradesJson: JSON.stringify(result.trades),
      rejectedSignalsJson: JSON.stringify(result.rejectedSignals),
      manifestJson: JSON.stringify(manifest),
      errorMessage: null,
      createdAt,
    });
    try {
      computeAndPersistRunIntelligence(runId);
    } catch {
      /* analysis persistence is best-effort */
    }
    return {
      ok: true as const,
      runId,
      manifest,
      quality: { h1: quality1h, h4: quality4h },
      degraded:
        (!quality1h.ok || (quality4h && !quality4h.ok)) && !strict,
      metrics: result.metrics,
      tradeCount: result.trades.length,
      engine,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    insertRun({
      id: runId,
      strategyVersionId,
      dataSnapshotId,
      engineVersion: ENGINE_VERSION,
      status: "error",
      metricsJson: null,
      tradesJson: null,
      rejectedSignalsJson: null,
      manifestJson: JSON.stringify(manifest),
      errorMessage: msg,
      createdAt,
    });
    return { ok: false as const, error: "engine", message: msg, runId };
  }
}

export function touchDb() {
  getDb();
}
