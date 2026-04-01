export const RELIABILITY_SCHEMA_VERSION = 1 as const;

/** Skor formülü / ceza ağırlıkları sürümü (kalibrasyon drift takibi). */
export const RELIABILITY_SCORING_VERSION = 1 as const;

export type BlockedMetricKey =
  | "summary"
  | "distributions"
  | "regimeBreakdown"
  | "consistencyScore"
  | "riskProfile"
  | "metricsEcho"
  | "rejectionAnalysis";

export interface ReliabilityOutput {
  schemaVersion: typeof RELIABILITY_SCHEMA_VERSION;
  isReliable: boolean;
  score: number;
  flags: string[];
  blockedMetrics: BlockedMetricKey[];
}
