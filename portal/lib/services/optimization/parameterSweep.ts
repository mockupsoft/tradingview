import { runApexV16Backtest } from "../../engine/apexV16/run";
import { runSimpleEmaBacktest } from "../../engine/simpleEma";
import type {
  ApexV16Config,
  Candle,
  Metrics,
  SimpleEmaConfig,
  StrategyConfig,
} from "../../types";
import { defaultApexV16Config } from "../../engine/apexV16/config";
import { defaultSimpleEmaConfig } from "../../strategy-defaults";

export const SWEEP_MAX_COMBINATIONS = 100;

export type ParamGrid = Record<string, (string | number | boolean)[]>;

function cartesianProduct<T extends Record<string, unknown>>(
  base: T,
  grid: ParamGrid,
): T[] {
  const keys = Object.keys(grid);
  if (keys.length === 0) return [{ ...base }];
  const out: T[] = [];
  const build = (idx: number, cur: Record<string, unknown>) => {
    if (idx >= keys.length) {
      out.push({ ...base, ...cur } as T);
      return;
    }
    const k = keys[idx]!;
    const vals = grid[k]!;
    for (const v of vals) {
      build(idx + 1, { ...cur, [k]: v });
    }
  };
  build(0, {});
  return out;
}

function pickMetric(m: Metrics): number {
  return m.netReturnPct;
}

export interface SweepResult {
  schemaVersion: 1;
  combinations: number;
  bestMetric: number;
  worstMetric: number;
  medianMetric: number;
  stdMetric: number;
  overfittingScore: number;
  bestConfig: StrategyConfig;
  worstConfig: StrategyConfig;
  results: { config: StrategyConfig; metrics: Metrics }[];
}

export function runParameterSweep(input: {
  engine: "simple_ema_v1" | "apex_v16";
  baseConfig: Partial<StrategyConfig>;
  grid: ParamGrid;
  candles1h: Candle[];
  candles4h?: Candle[];
  maxCombinations?: number;
}): SweepResult {
  const maxC = Math.min(
    input.maxCombinations ?? SWEEP_MAX_COMBINATIONS,
    SWEEP_MAX_COMBINATIONS,
  );
  const engine = input.engine;
  let base: StrategyConfig;
  if (engine === "simple_ema_v1") {
    base = {
      ...defaultSimpleEmaConfig(),
      ...(input.baseConfig as Partial<SimpleEmaConfig>),
      type: "simple_ema_v1",
    };
  } else {
    base = {
      ...defaultApexV16Config(),
      ...(input.baseConfig as Partial<ApexV16Config>),
      type: "apex_v16",
    };
  }

  const combos = cartesianProduct(
    base as unknown as Record<string, unknown>,
    input.grid,
  );
  if (combos.length > maxC) {
    throw new Error(
      `Too many combinations: ${combos.length} > ${maxC}. Refine grid.`,
    );
  }

  const results: { config: StrategyConfig; metrics: Metrics }[] = [];
  for (const c of combos) {
    const cfg = c as unknown as StrategyConfig;
    if (engine === "simple_ema_v1") {
      const r = runSimpleEmaBacktest(
        input.candles1h,
        cfg as SimpleEmaConfig,
      );
      results.push({ config: cfg, metrics: r.metrics });
    } else {
      if (!input.candles4h?.length) {
        throw new Error("apex_v16 sweep requires candles4h");
      }
      const r = runApexV16Backtest(
        input.candles1h,
        input.candles4h,
        cfg as ApexV16Config,
      );
      results.push({ config: cfg, metrics: r.metrics });
    }
  }

  const metrics = results.map((r) => pickMetric(r.metrics));
  const sorted = [...metrics].sort((a, b) => a - b);
  const bestMetric = sorted[sorted.length - 1] ?? 0;
  const worstMetric = sorted[0] ?? 0;
  const mid = Math.floor(sorted.length / 2);
  const medianMetric =
    sorted.length % 2 === 1
      ? sorted[mid]!
      : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const mean =
    metrics.length > 0
      ? metrics.reduce((a, b) => a + b, 0) / metrics.length
      : 0;
  const variance =
    metrics.length > 1
      ? metrics.reduce((s, x) => s + (x - mean) ** 2, 0) / (metrics.length - 1)
      : 0;
  const std = Math.sqrt(variance);
  const overfittingScore =
    std > 1e-9 ? (bestMetric - medianMetric) / (std + 1e-9) : 0;

  let bestIdx = 0;
  let worstIdx = 0;
  for (let i = 0; i < metrics.length; i++) {
    if (metrics[i]! >= metrics[bestIdx]!) bestIdx = i;
    if (metrics[i]! <= metrics[worstIdx]!) worstIdx = i;
  }

  return {
    schemaVersion: 1,
    combinations: results.length,
    bestMetric,
    worstMetric,
    medianMetric,
    stdMetric: std,
    overfittingScore,
    bestConfig: results[bestIdx]!.config,
    worstConfig: results[worstIdx]!.config,
    results,
  };
}
