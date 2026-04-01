import type { ReliabilityOutput } from "../../reliabilityTypes";
import type { Metrics, TradeRecord } from "../../types";

export const ANALYSIS_SCHEMA_VERSION = 1 as const;

export type RegimeLabel =
  | "trending_high_vol"
  | "trending_low_vol"
  | "ranging_high_vol"
  | "ranging_low_vol";

export interface RunAnalysisResult {
  schemaVersion: typeof ANALYSIS_SCHEMA_VERSION;
  /** Null when reliability engine blocks (do not display). */
  summary: {
    long: { trades: number; netPnl: number; winRate: number; avgBars: number };
    short: { trades: number; netPnl: number; winRate: number; avgBars: number };
    totalTrades: number;
    netPnl: number;
  } | null;
  distributions: {
    tradeDurationBars: { min: number; max: number; mean: number; p50: number; p90: number };
    netPnlBuckets: { label: string; count: number }[];
    winLoss: { wins: number; losses: number; breakeven: number };
  } | null;
  regimeBreakdown: Record<
    RegimeLabel,
    { trades: number; netPnl: number; winRate: number }
  > | null;
  riskProfile: {
    drawdownClusters: {
      count: number;
      avgDepthPct: number;
      maxDepthPct: number;
      avgDurationBars: number;
    };
    bestTrades: Pick<
      TradeRecord,
      "netPnl" | "side" | "entryBarIndex" | "exitBarIndex"
    >[];
    worstTrades: Pick<
      TradeRecord,
      "netPnl" | "side" | "entryBarIndex" | "exitBarIndex"
    >[];
  } | null;
  consistencyScore: number | null;
  /** Echo for context — null when blocked */
  metricsEcho: Metrics | null;
  /** Present after `applyReliabilityToRunAnalysis` */
  reliability?: ReliabilityOutput;
}

export interface RejectionAnalysisResult {
  schemaVersion: typeof ANALYSIS_SCHEMA_VERSION;
  horizonBars: number;
  epsilon: number;
  filterStats: {
    filter: string;
    blockedTrades: number;
    profitableBlocked: number;
    harmfulBlocked: number;
    neutralBlocked: number;
    score: number;
  }[];
  notes: string[];
}

export interface RegimeSeriesResult {
  labels: RegimeLabel[];
  barCount: number;
}
