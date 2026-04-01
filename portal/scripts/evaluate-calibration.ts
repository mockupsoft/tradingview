/**
 * Kullanım: npm run evaluate:calibration -- <recompute_batch_id>
 */
import { evaluateCalibration } from "../lib/services/reliability/calibrationDecision";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";

const batchId = process.argv[2];
if (!batchId || batchId.trim() === "") {
  console.error("Kullanım: npm run evaluate:calibration -- <recompute_batch_id>");
  process.exit(1);
}

const stats = getCalibrationBatchStats(batchId);
const decision = evaluateCalibration(stats);

const out = {
  recompute_batch_id: batchId,
  stats,
  decision,
};

console.log(JSON.stringify(out, null, 2));
