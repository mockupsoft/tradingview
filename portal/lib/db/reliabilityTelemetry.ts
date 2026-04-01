import { getDb } from "../db";
import {
  RELIABILITY_SCHEMA_VERSION,
  RELIABILITY_SCORING_VERSION,
} from "../reliabilityTypes";
import {
  REL_MIN_REJECTION_EVENTS,
  REL_MIN_REJECTION_PER_CODE,
  REL_MIN_TRADES_GLOBAL,
  REL_MIN_TRADES_PER_REGIME_CELL,
  REL_SWEEP_MAX_OVERFITTING_SCORE,
  REL_INSTABILITY_MAX_PF_REL_DELTA,
} from "../services/validation/reliabilityEngine";

export type ReliabilityTelemetryRow = {
  id: string;
  runId: string;
  symbol: string;
  tradeCount: number;
  isReliableOld: number | null;
  isReliableNew: number;
  scoreOld: number | null;
  scoreNew: number;
  flagsOldJson: string | null;
  flagsNewJson: string;
  blockedOldJson: string | null;
  blockedNewJson: string;
  deltaFlagsAddedJson: string;
  deltaFlagsRemovedJson: string;
  deltaBlockedAddedJson: string;
  deltaBlockedRemovedJson: string;
  thresholdSnapshotJson: string;
  reliabilityVersion: number;
  scoringVersion: number;
  recomputeBatchId: string;
  createdAt: number;
};

/** Motor + env ile uyumlu anlık eşik görüntüsü (kalibrasyon tekrarı için). */
export function buildThresholdSnapshotJson(): string {
  const requireParity =
    process.env.REQUIRE_PARITY_FOR_RELIABILITY === "1" ||
    process.env.REQUIRE_PARITY_FOR_RELIABILITY === "true";
  return JSON.stringify({
    REL_MIN_TRADES_GLOBAL,
    REL_MIN_TRADES_PER_REGIME_CELL,
    REL_MIN_REJECTION_EVENTS,
    REL_MIN_REJECTION_PER_CODE,
    REL_SWEEP_MAX_OVERFITTING_SCORE,
    REL_INSTABILITY_MAX_PF_REL_DELTA,
    REQUIRE_PARITY_FOR_RELIABILITY: requireParity,
  });
}

export function insertReliabilityTelemetry(row: ReliabilityTelemetryRow): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO reliability_recompute_telemetry (
      id, run_id, symbol, trade_count,
      is_reliable_old, is_reliable_new,
      score_old, score_new,
      flags_old_json, flags_new_json,
      blocked_old_json, blocked_new_json,
      delta_flags_added_json, delta_flags_removed_json,
      delta_blocked_added_json, delta_blocked_removed_json,
      threshold_snapshot_json,
      reliability_version, scoring_version,
      recompute_batch_id, created_at
    ) VALUES (
      @id, @runId, @symbol, @tradeCount,
      @isReliableOld, @isReliableNew,
      @scoreOld, @scoreNew,
      @flagsOldJson, @flagsNewJson,
      @blockedOldJson, @blockedNewJson,
      @deltaFlagsAddedJson, @deltaFlagsRemovedJson,
      @deltaBlockedAddedJson, @deltaBlockedRemovedJson,
      @thresholdSnapshotJson,
      @reliabilityVersion, @scoringVersion,
      @recomputeBatchId, @createdAt
    )`,
  ).run({
    id: row.id,
    runId: row.runId,
    symbol: row.symbol,
    tradeCount: row.tradeCount,
    isReliableOld: row.isReliableOld,
    isReliableNew: row.isReliableNew,
    scoreOld: row.scoreOld,
    scoreNew: row.scoreNew,
    flagsOldJson: row.flagsOldJson,
    flagsNewJson: row.flagsNewJson,
    blockedOldJson: row.blockedOldJson,
    blockedNewJson: row.blockedNewJson,
    deltaFlagsAddedJson: row.deltaFlagsAddedJson,
    deltaFlagsRemovedJson: row.deltaFlagsRemovedJson,
    deltaBlockedAddedJson: row.deltaBlockedAddedJson,
    deltaBlockedRemovedJson: row.deltaBlockedRemovedJson,
    thresholdSnapshotJson: row.thresholdSnapshotJson,
    reliabilityVersion: row.reliabilityVersion,
    scoringVersion: row.scoringVersion,
    recomputeBatchId: row.recomputeBatchId,
    createdAt: row.createdAt,
  });
}

export const defaultReliabilityVersion = RELIABILITY_SCHEMA_VERSION;
export const defaultScoringVersion = RELIABILITY_SCORING_VERSION;
