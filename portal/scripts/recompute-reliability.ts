/**
 * Tüm tamamlanmış koşular için güvenilirliği yeniden hesaplar,
 * run_analysis'teki eski reliability ile delta alır, telemetry tablosuna append-only yazar.
 *
 * Kullanım: pnpm exec tsx scripts/recompute-reliability.ts
 * veya:    npm run recompute:reliability
 */
import { randomUUID } from "crypto";
import { listOkRunIds, getRunAnalysisByRunId } from "../lib/db";
import {
  insertReliabilityTelemetry,
  buildThresholdSnapshotJson,
  defaultReliabilityVersion,
  defaultScoringVersion,
} from "../lib/db/reliabilityTelemetry";
import type { ReliabilityOutput } from "../lib/reliabilityTypes";
import { computeFreshReliabilityForRun } from "../lib/run-intelligence";
import type { RunAnalysisResult } from "../lib/services/analysis/types";
import { computeReliabilityDelta } from "../lib/services/reliability/delta";

function parseOldReliability(analysisJson: string): ReliabilityOutput | null {
  try {
    const parsed = JSON.parse(analysisJson) as RunAnalysisResult;
    return parsed.reliability ?? null;
  } catch {
    return null;
  }
}

function main(): void {
  const batchId = randomUUID();
  const createdAt = Date.now();
  const thresholdSnapshotJson = buildThresholdSnapshotJson();

  const runIds = listOkRunIds();
  let inserted = 0;
  let skipped = 0;

  for (const runId of runIds) {
    const fresh = computeFreshReliabilityForRun(runId);
    if (!fresh) {
      skipped++;
      continue;
    }

    const newRel = fresh.reliability;
    const analysisRow = getRunAnalysisByRunId(runId);
    const oldRel = analysisRow
      ? parseOldReliability(analysisRow.analysis_json)
      : null;

    const delta = computeReliabilityDelta(oldRel, newRel);

    insertReliabilityTelemetry({
      id: randomUUID(),
      runId,
      symbol: fresh.symbol,
      tradeCount: fresh.tradeCount,
      isReliableOld: oldRel == null ? null : oldRel.isReliable ? 1 : 0,
      isReliableNew: newRel.isReliable ? 1 : 0,
      scoreOld: oldRel?.score ?? null,
      scoreNew: newRel.score,
      flagsOldJson: oldRel == null ? null : JSON.stringify(oldRel.flags),
      flagsNewJson: JSON.stringify(newRel.flags),
      blockedOldJson:
        oldRel == null ? null : JSON.stringify(oldRel.blockedMetrics),
      blockedNewJson: JSON.stringify(newRel.blockedMetrics),
      deltaFlagsAddedJson: JSON.stringify(delta.delta_flags_added),
      deltaFlagsRemovedJson: JSON.stringify(delta.delta_flags_removed),
      deltaBlockedAddedJson: JSON.stringify(delta.delta_blocked_added),
      deltaBlockedRemovedJson: JSON.stringify(delta.delta_blocked_removed),
      thresholdSnapshotJson,
      reliabilityVersion: defaultReliabilityVersion,
      scoringVersion: defaultScoringVersion,
      recomputeBatchId: batchId,
      createdAt,
    });
    inserted++;
  }

  console.log(
    JSON.stringify(
      {
        recompute_batch_id: batchId,
        runs_total: runIds.length,
        telemetry_rows_inserted: inserted,
        runs_skipped_no_backtest: skipped,
        created_at: createdAt,
      },
      null,
      2,
    ),
  );
}

main();
