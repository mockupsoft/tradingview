/**
 * Üretim kapsamı (SW + HL) uncertainty kalitesi — OW yok.
 * npx tsx scripts/validate-production-scope-uncertainty.ts [--min-rows=1000]
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import { pickPairSequence } from "../lib/services/reliability/calibrationExportPairOrdering";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import { formatProductionScopeUncertaintyReport } from "../lib/services/reliability/formatProductionScopeUncertainty";
import { computeProductionScopeUncertaintyQuality } from "../lib/services/reliability/validateUncertaintyHintPredictiveness";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

function hindsightFromBatches(
  batchA: string,
  batchB: string,
): HindsightOptimal {
  const sa = getCalibrationBatchStats(batchA);
  const sb = getCalibrationBatchStats(batchB);
  if (sa.totalRuns === 0 && sb.totalRuns === 0) return "neither";
  if (sa.avgScoreDelta > sb.avgScoreDelta) return "deploy_a";
  if (sb.avgScoreDelta > sa.avgScoreDelta) return "deploy_b";
  return batchA.localeCompare(batchB) <= 0 ? "deploy_a" : "deploy_b";
}

function main() {
  let minRows = 1000;
  for (const a of process.argv.slice(2)) {
    if (a.startsWith("--min-rows="))
      minRows = Math.max(1, parseInt(a.slice("--min-rows=".length), 10) || 1000);
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT recompute_batch_id AS id, MIN(created_at) AS t
       FROM reliability_recompute_telemetry
       GROUP BY recompute_batch_id
       ORDER BY t ASC`,
    )
    .all() as { id: string; t: number }[];

  const batchIds = rows
    .map((r) => r.id)
    .filter((id) => getCalibrationBatchStats(id).totalRuns > 0);

  const pairs = pickPairSequence("interleave_legacy_halves", batchIds);
  const comparisons: CalibrationValidationHistory["comparisons"] = [];
  for (let i = 0; i < minRows; i++) {
    const [a, b] = pairs[i % pairs.length]!;
    comparisons.push({
      id: `seq-${i}`,
      batchA: a,
      batchB: b,
      hindsightOptimal: hindsightFromBatches(a, b),
    });
  }

  const history: CalibrationValidationHistory = { comparisons };
  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;
  const r = computeProductionScopeUncertaintyQuality(history, th);
  console.log(JSON.stringify(r, null, 2));
  console.log("\n" + formatProductionScopeUncertaintyReport(r));
}

main();
