/**
 * Export ile aynı history inşası + replay; gate status dağılımı ve pencere eş-oluşumu.
 * Kullanım: npx tsx scripts/diagnose-coverage-gate-status.ts [--min-rows=1000] [--uv-k=25] [--uv-h=0]
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import { replayCalibrationHistoryRows } from "../lib/services/reliability/replayCalibrationHistoryRows";
import type { CoverageGateStatus } from "../lib/services/reliability/calibrationCoverageGate";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

const STATUSES: CoverageGateStatus[] = ["BLOCK", "WARNING", "OK", "STRONG"];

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

function allOrderedPairs(batchIds: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < batchIds.length; i++) {
    for (let j = 0; j < batchIds.length; j++) {
      if (i === j) continue;
      out.push([batchIds[i]!, batchIds[j]!]);
    }
  }
  return out;
}

function buildHistory(minRows: number): CalibrationValidationHistory {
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

  const orderedPairs = allOrderedPairs(batchIds);
  const comparisons: CalibrationValidationHistory["comparisons"] = [];
  for (let i = 0; i < minRows; i++) {
    const [a, b] = orderedPairs[i % orderedPairs.length]!;
    comparisons.push({
      id: `seq-${i}`,
      batchA: a,
      batchB: b,
      hindsightOptimal: hindsightFromBatches(a, b),
    });
  }
  return { comparisons };
}

function countTransitions(s: CoverageGateStatus[]): Record<string, Record<string, number>> {
  const m: Record<string, Record<string, number>> = {};
  for (const a of STATUSES) {
    m[a] = {};
    for (const b of STATUSES) m[a]![b] = 0;
  }
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i]!;
    const b = s[i + 1]!;
    m[a]![b] = (m[a]![b] ?? 0) + 1;
  }
  return m;
}

function longestStreaks(s: CoverageGateStatus[]): Record<CoverageGateStatus, number> {
  const best: Record<string, number> = { BLOCK: 0, WARNING: 0, OK: 0, STRONG: 0 };
  let run = 1;
  for (let i = 1; i <= s.length; i++) {
    if (i < s.length && s[i] === s[i - 1]) {
      run++;
    } else {
      const st = s[i - 1]!;
      if (run > (best[st] ?? 0)) best[st] = run;
      run = 1;
    }
  }
  return best as Record<CoverageGateStatus, number>;
}

/** Preflight ile aynı: indeks i için [i+1+H, i+1+H+K) */
function forwardWindowsBoth(
  s: CoverageGateStatus[],
  H: number,
  K: number,
  a: CoverageGateStatus,
  b: CoverageGateStatus,
): { eligible: number; total: number } {
  const n = s.length;
  let eligible = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const start = i + 1 + H;
    const end = start + K;
    if (end > n) continue;
    total++;
    let ha = false,
      hb = false;
    for (let j = start; j < end; j++) {
      if (s[j] === a) ha = true;
      if (s[j] === b) hb = true;
      if (ha && hb) break;
    }
    if (ha && hb) eligible++;
  }
  return { eligible, total };
}

/** Ardışık 25 satırlık dilimler (satır indeksleri t..t+24) içinde her iki status */
function sliding25Both(
  s: CoverageGateStatus[],
  a: CoverageGateStatus,
  b: CoverageGateStatus,
): { count: number; total: number } {
  const W = 25;
  if (s.length < W) return { count: 0, total: 0 };
  let count = 0;
  const total = s.length - W + 1;
  for (let t = 0; t <= s.length - W; t++) {
    let ha = false,
      hb = false;
    for (let j = t; j < t + W; j++) {
      if (s[j] === a) ha = true;
      if (s[j] === b) hb = true;
      if (ha && hb) break;
    }
    if (ha && hb) count++;
  }
  return { count, total };
}

function main() {
  const argv = process.argv.slice(2);
  let minRows = 1000;
  let K = 25;
  let H = 0;
  for (const a of argv) {
    if (a.startsWith("--min-rows="))
      minRows = parseInt(a.slice("--min-rows=".length), 10) || 1000;
    if (a.startsWith("--uv-k=")) K = parseInt(a.slice("--uv-k=".length), 10) || 25;
    if (a.startsWith("--uv-h=")) H = parseInt(a.slice("--uv-h=".length), 10) || 0;
  }

  const history = buildHistory(minRows);
  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;
  const { rowStatus } = replayCalibrationHistoryRows(history, th);
  const n = rowStatus.length;

  const counts: Record<string, number> = { BLOCK: 0, WARNING: 0, OK: 0, STRONG: 0 };
  for (const st of rowStatus) counts[st] = (counts[st] ?? 0) + 1;

  const trans = countTransitions(rowStatus);
  const streaks = longestStreaks(rowStatus);

  const preSw = forwardWindowsBoth(rowStatus, H, K, "STRONG", "WARNING");
  const preOw = forwardWindowsBoth(rowStatus, H, K, "OK", "WARNING");
  const preOs = forwardWindowsBoth(rowStatus, H, K, "OK", "STRONG");

  const slideSw = sliding25Both(rowStatus, "STRONG", "WARNING");
  const slideOw = sliding25Both(rowStatus, "OK", "WARNING");
  const slideOs = sliding25Both(rowStatus, "OK", "STRONG");

  const out = {
    n,
    minRows,
    uvH: H,
    uvK: K,
    statusCounts: counts,
    statusShare: Object.fromEntries(
      Object.entries(counts).map(([k, v]) => [k, n > 0 ? v / n : 0]),
    ),
    transitionNextRow: trans,
    longestStreaks: streaks,
    forwardWindows_preflightGeometry: {
      STRONG_WARNING: preSw,
      OK_WARNING: preOw,
      OK_STRONG: preOs,
    },
    sliding25_consecutiveRows: {
      STRONG_WARNING: slideSw,
      OK_WARNING: slideOw,
      OK_STRONG: slideOs,
    },
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
