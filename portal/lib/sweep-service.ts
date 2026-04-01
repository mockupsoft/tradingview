import { fetchLastMonth1h, fetchLastMonth4h } from "./binance";
import { serializeBars1h, serializeBarsApex } from "./barsSnapshot";
import { DATA_SOURCE_BINANCE_SPOT } from "./constants";
import { assessDataQuality } from "./data-quality";
import {
  findDataSnapshotByHash,
  insertDataSnapshot,
  insertParameterSweep,
} from "./db";
import { hashJson } from "./hash";
import { defaultApexV16Config } from "./engine/apexV16/config";
import { defaultSimpleEmaConfig } from "./strategy-defaults";
import { runParameterSweep } from "./services/optimization/parameterSweep";
import type { ApexV16Config, SimpleEmaConfig, StrategyConfig } from "./types";
import { postSweepBodySchema } from "./validation";
import type { z } from "zod";

type SweepInput = z.infer<typeof postSweepBodySchema>;

function resolveBaseConfig(
  engine: "simple_ema_v1" | "apex_v16",
  raw?: Record<string, unknown>,
): StrategyConfig {
  if (engine === "simple_ema_v1") {
    return {
      ...defaultSimpleEmaConfig(),
      ...(raw as Partial<SimpleEmaConfig>),
      type: "simple_ema_v1",
    };
  }
  return {
    ...defaultApexV16Config(),
    ...(raw as Partial<ApexV16Config>),
    type: "apex_v16",
  };
}

export async function executeSweep(input: SweepInput) {
  const symbol = input.symbol.toUpperCase();
  const strict = input.strictDataQuality !== false;
  const strictFull = input.strictDataQualityFull === true;

  const candles1h = await fetchLastMonth1h(symbol);
  const quality1h = assessDataQuality(candles1h, { strictFull });
  let candles4h: import("./types").Candle[] | undefined;
  let quality4h = null;

  if (input.engine === "apex_v16") {
    candles4h = await fetchLastMonth4h(symbol);
    quality4h = assessDataQuality(candles4h, { minBars: 40, strictFull });
    if ((!quality1h.ok || !quality4h.ok) && strict) {
      return {
        ok: false as const,
        error: "data_quality" as const,
        quality: { h1: quality1h, h4: quality4h },
      };
    }
  } else if (!quality1h.ok && strict) {
    return {
      ok: false as const,
      error: "data_quality" as const,
      quality: { h1: quality1h },
    };
  }

  const barsPayload =
    input.engine === "apex_v16" && candles4h
      ? { candles1h, candles4h }
      : { candles1h };
  const barsHash = hashJson(barsPayload);
  const barsJson =
    input.engine === "apex_v16" && candles4h
      ? serializeBarsApex(candles1h, candles4h)
      : serializeBars1h(candles1h);

  let dataSnapshotId = findDataSnapshotByHash(barsHash)?.id;
  if (!dataSnapshotId) {
    dataSnapshotId = crypto.randomUUID();
    insertDataSnapshot({
      id: dataSnapshotId,
      symbol,
      interval: "1h",
      rangeStartMs: quality1h.rangeStartMs,
      rangeEndMs: quality1h.rangeEndMs,
      source: DATA_SOURCE_BINANCE_SPOT,
      barsHash,
      rowCount: quality1h.rowCount,
      qualityJson: JSON.stringify({ h1: quality1h, h4: quality4h }),
      barsJson,
    });
  }

  const base = resolveBaseConfig(
    input.engine,
    input.baseConfig as Record<string, unknown> | undefined,
  );
  const baseConfigHash = hashJson(base);

  const sweep = runParameterSweep({
    engine: input.engine,
    baseConfig: base as Partial<StrategyConfig>,
    grid: input.grid,
    candles1h,
    candles4h: candles4h ?? undefined,
    maxCombinations: input.maxCombinations,
  });

  const sweepId = crypto.randomUUID();
  const createdAt = Date.now();
  insertParameterSweep({
    id: sweepId,
    baseConfigHash,
    dataSnapshotId,
    gridJson: JSON.stringify(input.grid),
    summaryJson: JSON.stringify(sweep),
    bestRunId: null,
    worstRunId: null,
    createdAt,
  });

  return {
    ok: true as const,
    sweepId,
    dataSnapshotId,
    summary: sweep,
  };
}
