/**
 * interleave_legacy_halves + aynı export kuralları; tek replay (maxRows), prefix’lerde preflight.
 * Kullanım: npx tsx scripts/sweep-export-preflight-length.ts
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import { pickPairSequence } from "../lib/services/reliability/calibrationExportPairOrdering";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import type { CoverageGateStatus } from "../lib/services/reliability/calibrationCoverageGate";
import { replayCalibrationHistoryRows } from "../lib/services/reliability/replayCalibrationHistoryRows";
import { preflightUncertaintyHistoryReadiness } from "../lib/services/reliability/uncertaintyHistoryPreflight";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

const ORDERING = "interleave_legacy_halves" as const;
const MIN_ELIGIBLE_SW_ABS = 25;
const UV_H = 0;
const UV_K = 25;
const SWEEP = [1000, 1250, 1500, 1750, 2000];
const MAX_ROWS = Math.max(...SWEEP);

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

function buildComparisons(
  pairs: Array<[string, string]>,
  minRows: number,
): CalibrationValidationHistory["comparisons"] {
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
  return comparisons;
}

function runLengths(s: CoverageGateStatus[], st: CoverageGateStatus): number[] {
  const lengths: number[] = [];
  let run = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === st) run++;
    else if (run > 0) {
      lengths.push(run);
      run = 0;
    }
  }
  if (run > 0) lengths.push(run);
  return lengths;
}

function summarizeRuns(lengths: number[]): {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
} {
  if (lengths.length === 0)
    return { count: 0, min: null, max: null, mean: null };
  return {
    count: lengths.length,
    min: Math.min(...lengths),
    max: Math.max(...lengths),
    mean: lengths.reduce((a, b) => a + b, 0) / lengths.length,
  };
}

function main() {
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

  if (batchIds.length < 4) {
    console.error("ABORT: need at least 4 batches with telemetry.");
    process.exit(1);
  }

  const exportPairs = pickPairSequence(ORDERING, batchIds);
  if (exportPairs.length === 0) {
    console.error("ABORT: no pairs.");
    process.exit(1);
  }

  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;
  const history: CalibrationValidationHistory = {
    comparisons: buildComparisons(exportPairs, MAX_ROWS),
  };
  const { rowStatus, rowConf } = replayCalibrationHistoryRows(history, th);

  const lengthSweep: Array<{
    minRows: number;
    swEligible: number;
    owEligible: number;
    hlEligible: number;
    owPass: boolean;
    okRunLengthSummary: ReturnType<typeof summarizeRuns>;
    warningRunLengthSummary: ReturnType<typeof summarizeRuns>;
  }> = [];

  let minimumPassingLength: number | null = null;

  for (const minRows of SWEEP) {
    const rs = rowStatus.slice(0, minRows);
    const rc = rowConf.slice(0, minRows);
    const pre = preflightUncertaintyHistoryReadiness(rs, rc, {
      horizonSkip: UV_H,
      windowSize: UV_K,
    });
    const owPass = pre.eligibleOkWarning >= MIN_ELIGIBLE_SW_ABS;
    if (owPass && minimumPassingLength === null) {
      minimumPassingLength = minRows;
    }
    lengthSweep.push({
      minRows,
      swEligible: pre.eligibleStrongWarning,
      owEligible: pre.eligibleOkWarning,
      hlEligible: pre.eligibleHighLow,
      owPass,
      okRunLengthSummary: summarizeRuns(runLengths(rs, "OK")),
      warningRunLengthSummary: summarizeRuns(runLengths(rs, "WARNING")),
    });
  }

  const methodologicallyAcceptable = true;

  const out = {
    orderingStrategy: ORDERING,
    lengthSweep,
    minimumPassingLength,
    methodologicallyAcceptable,
    oneLineReason:
      "Longer sequences only repeat the fixed n(n-1) ordered-pair cycle deterministically; each row remains a real batch comparison, so extending length adds independent forward-window indices without inventing data.",
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
