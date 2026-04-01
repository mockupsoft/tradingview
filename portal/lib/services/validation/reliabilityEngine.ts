/**
 * Reliability-first gate: determines which run-analysis metrics may be exposed.
 * Strict: unreliable metrics are nulled in `applyReliabilityToRunAnalysis`, not "warned".
 */
import type {
  BlockedMetricKey,
  ReliabilityOutput,
} from "../../reliabilityTypes";
import { RELIABILITY_SCHEMA_VERSION } from "../../reliabilityTypes";
import type { DataQualityReport } from "../../types";
import type { Metrics, TradeRecord } from "../../types";
import type { RejectionAnalysisResult } from "../analysis/types";
import type { RegimeLabel, RunAnalysisResult } from "../analysis/types";
import type { SweepResult } from "../optimization/parameterSweep";
import type { ParityCheckResult } from "./parityChecker";

export type { BlockedMetricKey, ReliabilityOutput } from "../../reliabilityTypes";

// --- Thresholds (strict internal product defaults) ---

/** Below this, almost all derived analytics are blocked. */
export const REL_MIN_TRADES_GLOBAL = 20;

/** Regime cell must have at least this many trades to expose that cell (we still block whole regime if any cell rule fails). */
export const REL_MIN_TRADES_PER_REGIME_CELL = 5;

/** Total rejection events needed before filter-level scores are shown. */
export const REL_MIN_REJECTION_EVENTS = 30;

/** Per filter code: below this, that code's score is not reliable (table row hidden). */
export const REL_MIN_REJECTION_PER_CODE = 8;

/** Sweep: combinations > 1 on one window = selection risk; block sweep-derived "best" if overfitting score exceeds this. */
export const REL_SWEEP_MAX_OVERFITTING_SCORE = 2.5;

/** Leave-one-out PF relative swing vs full-sample PF — above = unstable. */
export const REL_INSTABILITY_MAX_PF_REL_DELTA = 0.4;

const EPS = 1e-12;

export interface ReliabilityInput {
  metrics: Metrics;
  trades: TradeRecord[];
  tradeCount: number;
  /** From rejectionAnalyzer output; optional if not computed */
  rejectionAnalysis?: RejectionAnalysisResult | null;
  /** Per-regime trade counts (from run analysis regime breakdown) */
  regimeCellCounts?: Partial<Record<RegimeLabel, number>>;
  sweep?: SweepResult | null;
  parity?: ParityCheckResult | null;
  dataQuality?: DataQualityReport | null;
  /** If true, parity PASS is required for isReliable */
  requireParityPass?: boolean;
}

function profitFactorFromTrades(trades: TradeRecord[]): number {
  const gp = trades
    .filter((t) => t.netPnl > 0)
    .reduce((s, t) => s + t.netPnl, 0);
  const gl = Math.abs(
    trades.filter((t) => t.netPnl < 0).reduce((s, t) => s + t.netPnl, 0),
  );
  if (gl < EPS) return gp > 0 ? 100 : 0;
  return gp / gl;
}

function metricInstability(trades: TradeRecord[], basePf: number): boolean {
  const n = trades.length;
  if (n < 8 || n > 200) {
    return n < 8;
  }
  const pf0 = basePf > 0 ? basePf : profitFactorFromTrades(trades);
  let maxRel = 0;
  for (let i = 0; i < n; i++) {
    const sub = trades.filter((_, j) => j !== i);
    const pf1 = profitFactorFromTrades(sub);
    const denom = Math.max(EPS, pf0);
    maxRel = Math.max(maxRel, Math.abs(pf1 - pf0) / denom);
  }
  return maxRel > REL_INSTABILITY_MAX_PF_REL_DELTA;
}

function scoreFromFlags(flags: string[], blocked: Set<BlockedMetricKey>): number {
  let s = 100;
  for (const f of flags) {
    if (
      f.startsWith("CRITICAL_") ||
      f === "DATA_QUALITY_NOT_OK" ||
      f === "PARITY_REQUIRED_FAIL"
    ) {
      s -= 40;
    } else if (f.startsWith("BLOCK_")) {
      s -= 25;
    } else {
      s -= 15;
    }
  }
  if (blocked.size >= 5) s -= 20;
  return Math.max(0, Math.min(100, Math.round(s)));
}

/**
 * Compute reliability gate. Does not mutate inputs.
 */
export function computeReliability(input: ReliabilityInput): ReliabilityOutput {
  const flags: string[] = [];
  const blocked = new Set<BlockedMetricKey>();
  const {
    metrics,
    trades,
    tradeCount,
    rejectionAnalysis,
    regimeCellCounts,
    sweep,
    parity,
    dataQuality,
    requireParityPass,
  } = input;

  const push = (f: string) => {
    if (!flags.includes(f)) flags.push(f);
  };

  // 1) Data quality — hard fail for any analysis trust
  if (dataQuality && !dataQuality.ok) {
    push("CRITICAL_DATA_QUALITY");
    [
      "summary",
      "distributions",
      "regimeBreakdown",
      "consistencyScore",
      "riskProfile",
      "metricsEcho",
      "rejectionAnalysis",
    ].forEach((k) => blocked.add(k as BlockedMetricKey));
  }

  // 2) Global trade count
  if (tradeCount < REL_MIN_TRADES_GLOBAL) {
    push(`BLOCK_LOW_TRADE_COUNT_${tradeCount}_LT_${REL_MIN_TRADES_GLOBAL}`);
    [
      "summary",
      "distributions",
      "regimeBreakdown",
      "consistencyScore",
      "riskProfile",
      "metricsEcho",
    ].forEach((k) => blocked.add(k as BlockedMetricKey));
  }

  // 3) Regime cells — if any exposed cell would be below threshold, block entire regime breakdown
  if (regimeCellCounts && tradeCount >= REL_MIN_TRADES_GLOBAL) {
    const cells = Object.values(regimeCellCounts).filter((c) => (c ?? 0) > 0);
    if (cells.some((c) => c! < REL_MIN_TRADES_PER_REGIME_CELL)) {
      push(
        `BLOCK_REGIME_CELL_LT_${REL_MIN_TRADES_PER_REGIME_CELL}`,
      );
      blocked.add("regimeBreakdown");
    }
  }

  // 4) Rejection analysis sample
  const rejTotal = rejectionAnalysis?.filterStats.reduce(
    (s, r) => s + r.blockedTrades,
    0,
  ) ?? 0;
  if (rejectionAnalysis && rejTotal > 0 && rejTotal < REL_MIN_REJECTION_EVENTS) {
    push(`BLOCK_REJECTION_SAMPLE_LT_${REL_MIN_REJECTION_EVENTS}`);
    blocked.add("rejectionAnalysis");
  }
  if (rejectionAnalysis) {
    for (const row of rejectionAnalysis.filterStats) {
      if (
        row.blockedTrades > 0 &&
        row.blockedTrades < REL_MIN_REJECTION_PER_CODE
      ) {
        push(`BLOCK_REJECTION_CODE_${row.filter}_LOW_N`);
        blocked.add("rejectionAnalysis");
        break;
      }
    }
  }

  // 5) Sweep selection bias
  if (sweep && sweep.combinations > 1) {
    if (sweep.overfittingScore > REL_SWEEP_MAX_OVERFITTING_SCORE) {
      push("BLOCK_SWEEP_HIGH_SELECTION_BIAS");
    }
    if (sweep.stdMetric < EPS && sweep.combinations > 5) {
      push("BLOCK_SWEEP_ZERO_VARIANCE_GRID");
    }
  }

  // 6) Metric instability (PF)
  if (tradeCount >= REL_MIN_TRADES_GLOBAL && trades.length === tradeCount) {
    const unstable = metricInstability(trades, metrics.profitFactor);
    if (unstable) {
      push("BLOCK_METRIC_INSTABILITY_PF");
      blocked.add("consistencyScore");
      blocked.add("riskProfile");
    }
  }

  // 7) Optional parity
  if (requireParityPass) {
    if (!parity) {
      push("PARITY_REQUIRED_FAIL");
      [
        "summary",
        "distributions",
        "regimeBreakdown",
        "consistencyScore",
        "riskProfile",
        "metricsEcho",
      ].forEach((k) => blocked.add(k as BlockedMetricKey));
    } else if (parity.status !== "PASS") {
      push("PARITY_REQUIRED_FAIL");
      [
        "summary",
        "distributions",
        "regimeBreakdown",
        "consistencyScore",
        "riskProfile",
        "metricsEcho",
      ].forEach((k) => blocked.add(k as BlockedMetricKey));
    }
  }

  flags.sort((a, b) => {
    const pa = a.startsWith("CRITICAL") ? 0 : a.startsWith("PARITY") ? 1 : 2;
    const pb = b.startsWith("CRITICAL") ? 0 : b.startsWith("PARITY") ? 1 : 2;
    return pa - pb || a.localeCompare(b);
  });

  const blockedMetrics = [...blocked];
  const critical =
    flags.some((f) => f.startsWith("CRITICAL")) ||
    flags.includes("PARITY_REQUIRED_FAIL");
  const score = scoreFromFlags(flags, blocked);
  const isReliable =
    !critical &&
    score >= 55 &&
    !blocked.has("summary") &&
    !blocked.has("metricsEcho");

  return {
    schemaVersion: RELIABILITY_SCHEMA_VERSION,
    isReliable,
    score,
    flags,
    blockedMetrics,
  } satisfies ReliabilityOutput;
}

/**
 * Apply reliability: null-out blocked sections. Caller persists this shape.
 */
export function applyReliabilityToRunAnalysis(
  raw: RunAnalysisResult,
  rel: ReliabilityOutput,
): RunAnalysisResult {
  const b = new Set(rel.blockedMetrics);
  const nullSummary = b.has("summary");
  const nullDist = b.has("distributions");
  const nullReg = b.has("regimeBreakdown");
  const nullCons = b.has("consistencyScore");
  const nullRisk = b.has("riskProfile");
  const nullEcho = b.has("metricsEcho");

  return {
    ...raw,
    summary: nullSummary ? null : raw.summary,
    distributions: nullDist ? null : raw.distributions,
    regimeBreakdown: nullReg ? null : raw.regimeBreakdown,
    consistencyScore: nullCons ? null : raw.consistencyScore,
    riskProfile: nullRisk ? null : raw.riskProfile,
    metricsEcho: nullEcho ? null : raw.metricsEcho,
    reliability: rel,
  };
}

/** Strip rejection filter stats when unreliable (JSON-safe). */
export function applyReliabilityToRejectionAnalysis(
  raw: RejectionAnalysisResult,
  rel: ReliabilityOutput,
): RejectionAnalysisResult {
  if (rel.blockedMetrics.includes("rejectionAnalysis")) {
    return {
      ...raw,
      filterStats: [],
      notes: [...raw.notes, "RELIABILITY_BLOCKED_REJECTION_ANALYSIS"],
    };
  }
  return raw;
}
