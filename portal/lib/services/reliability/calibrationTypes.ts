/**
 * Kalibrasyon batch istatistikleri (SQLite loader + evaluateCalibration girdisi).
 */

export interface CalibrationBucketStats {
  n: number;
  rToU: number;
  uToR: number;
  /** is_reliable_old=1 olan satırlar / is_reliable_old dolu satırlar (%) */
  oldReliablePct: number;
  /** is_reliable_new=1 / n (%) */
  newReliablePct: number;
}

export interface CalibrationSymbolStats {
  symbol: string;
  n: number;
  rToU: number;
  uToR: number;
  oldReliablePct: number;
  newReliablePct: number;
}

export interface CalibrationBatchStats {
  batchId: string;
  totalRuns: number;
  rToU: number;
  uToR: number;
  avgScoreDelta: number;
  buckets: {
    lt20: CalibrationBucketStats;
    between20And50: CalibrationBucketStats;
    ge50: CalibrationBucketStats;
  };
  symbolStats: CalibrationSymbolStats[];
}
