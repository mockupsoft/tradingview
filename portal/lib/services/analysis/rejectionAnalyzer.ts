import type { Candle, RejectedSignal } from "../../types";
import {
  ANALYSIS_SCHEMA_VERSION,
  type RejectionAnalysisResult,
} from "./types";

const DEFAULT_HORIZON = 5;
const DEFAULT_EPS = 1e-4;

function forwardOutcome(
  candles: Candle[],
  barIndex: number,
  horizon: number,
  intendedSide: "long" | "short",
): number | null {
  const i = barIndex;
  const j = i + horizon;
  if (i < 0 || j >= candles.length) return null;
  const c0 = candles[i]?.close;
  const c1 = candles[j]?.close;
  if (!c0 || !c1 || c0 <= 0) return null;
  const ret = c1 / c0 - 1;
  if (intendedSide === "long") return ret;
  return -ret;
}

/**
 * Aggregate rejections by `code` (fallback `reason`) and counterfactual forward return.
 */
export function analyzeRejections(input: {
  rejectedSignals: RejectedSignal[];
  candles1h: Candle[];
  horizonBars?: number;
  epsilon?: number;
}): RejectionAnalysisResult {
  const horizon = input.horizonBars ?? DEFAULT_HORIZON;
  const epsilon = input.epsilon ?? DEFAULT_EPS;
  const candles = input.candles1h;
  const notes: string[] = [];

  const byFilter = new Map<
    string,
    {
      blocked: number;
      profitable: number;
      harmful: number;
      neutral: number;
    }
  >();

  for (const r of input.rejectedSignals) {
    const key = r.code ?? r.reason;
    if (!byFilter.has(key)) {
      byFilter.set(key, {
        blocked: 0,
        profitable: 0,
        harmful: 0,
        neutral: 0,
      });
    }
    const agg = byFilter.get(key)!;
    agg.blocked++;
    const out = forwardOutcome(candles, r.barIndex, horizon, r.intendedSide);
    if (out === null) {
      agg.neutral++;
      continue;
    }
    if (out > epsilon) agg.profitable++;
    else if (out < -epsilon) agg.harmful++;
    else agg.neutral++;
  }

  if (input.rejectedSignals.length === 0) {
    notes.push("no_rejections_recorded");
  }

  const filterStats = [...byFilter.entries()].map(([filter, v]) => {
    const blocked = v.blocked;
    const score =
      blocked > 0 ? (v.harmful - v.profitable) / blocked : 0;
    return {
      filter,
      blockedTrades: blocked,
      profitableBlocked: v.profitable,
      harmfulBlocked: v.harmful,
      neutralBlocked: v.neutral,
      score,
    };
  });

  filterStats.sort((a, b) => b.blockedTrades - a.blockedTrades);

  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    horizonBars: horizon,
    epsilon,
    filterStats: filterStats.map((f) => ({
      filter: f.filter,
      blockedTrades: f.blockedTrades,
      profitableBlocked: f.profitableBlocked,
      harmfulBlocked: f.harmfulBlocked,
      neutralBlocked: f.neutralBlocked,
      score: f.score,
    })),
    notes,
  };
}
