import { getRunById, insertParityResult } from "./db";
import {
  checkParity,
  type ParityMetrics,
} from "./services/validation/parityChecker";

export function recordParityForRun(runId: string, tvMetrics: ParityMetrics) {
  const row = getRunById(runId);
  if (!row) {
    return { ok: false as const, error: "not_found" as const };
  }
  if (!row.metrics_json) {
    return { ok: false as const, error: "no_metrics" as const };
  }
  const portal = JSON.parse(row.metrics_json) as ParityMetrics;
  const result = checkParity(portal, tvMetrics);
  const id = crypto.randomUUID();
  insertParityResult({
    id,
    runId,
    portalMetricsJson: row.metrics_json,
    tvMetricsJson: JSON.stringify(tvMetrics),
    resultJson: JSON.stringify(result),
    createdAt: Date.now(),
  });
  return { ok: true as const, result, parityId: id };
}
