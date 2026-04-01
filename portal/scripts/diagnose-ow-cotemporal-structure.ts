/**
 * OK+WARNING ileri pencerelerde neden seyrek: geçişler, koşular, modifier, zaman.
 * Kullanım: npx tsx scripts/diagnose-ow-cotemporal-structure.ts [--min-rows=1000] [--window=25]
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import { analyzeCalibrationDatasetCoverage } from "../lib/services/reliability/analyzeCalibrationDatasetCoverage";
import {
  coverageGateScalarBaseStatus,
  evaluateCalibrationCoverageGate,
  type CoverageGateStatus,
} from "../lib/services/reliability/calibrationCoverageGate";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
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

function countTransitions(
  s: CoverageGateStatus[],
): Record<string, Record<string, number>> {
  const m: Record<string, Record<string, number>> = {};
  for (const a of STATUSES) {
    m[a] = {};
    for (const b of STATUSES) m[a]![b] = 0;
  }
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i]!;
    const b = s[i + 1]!;
    m[a]![b]!++;
  }
  return m;
}

function longestStreaks(
  s: CoverageGateStatus[],
): Record<CoverageGateStatus, number> {
  const best: Record<string, number> = {
    BLOCK: 0,
    WARNING: 0,
    OK: 0,
    STRONG: 0,
  };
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

function runLengths(s: CoverageGateStatus[], st: CoverageGateStatus): number[] {
  const lengths: number[] = [];
  let run = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === st) {
      run++;
    } else if (run > 0) {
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
  p50: number | null;
} {
  if (lengths.length === 0)
    return { count: 0, min: null, max: null, mean: null, p50: null };
  const sorted = [...lengths].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor((n - 1) / 2);
  return {
    count: n,
    min: sorted[0]!,
    max: sorted[n - 1]!,
    mean: sorted.reduce((a, b) => a + b, 0) / n,
    p50: n % 2 === 1 ? sorted[mid]! : (sorted[mid]! + sorted[mid + 1]!) / 2,
  };
}

/** Her i için: i+1..i+W içinde hedef var mı */
function forwardHasWithin(
  s: CoverageGateStatus[],
  i: number,
  W: number,
  target: CoverageGateStatus,
): boolean {
  const end = Math.min(i + W, s.length - 1);
  for (let j = i + 1; j <= end; j++) {
    if (s[j] === target) return true;
  }
  return false;
}

function countFollowWithin(
  s: CoverageGateStatus[],
  from: CoverageGateStatus,
  to: CoverageGateStatus,
  W: number,
): { anchors: number; withTargetWithinW: number } {
  let anchors = 0;
  let withTarget = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== from) continue;
    anchors++;
    if (forwardHasWithin(s, i, W, to)) withTarget++;
  }
  return { anchors, withTargetWithinW: withTarget };
}

function slidingWindowOwBreakdown(
  s: CoverageGateStatus[],
  W: number,
): {
  okOnly: number;
  warningOnly: number;
  okAndWarning: number;
  neither: number;
  totalWindows: number;
} {
  if (s.length < W) {
    return {
      okOnly: 0,
      warningOnly: 0,
      okAndWarning: 0,
      neither: 0,
      totalWindows: 0,
    };
  }
  let okOnly = 0,
    warningOnly = 0,
    okAndWarning = 0,
    neither = 0;
  const totalWindows = s.length - W + 1;
  for (let t = 0; t <= s.length - W; t++) {
    let hasOk = false,
      hasW = false;
    for (let j = t; j < t + W; j++) {
      if (s[j] === "OK") hasOk = true;
      if (s[j] === "WARNING") hasW = true;
    }
    if (hasOk && hasW) okAndWarning++;
    else if (hasOk && !hasW) okOnly++;
    else if (!hasOk && hasW) warningOnly++;
    else neither++;
  }
  return { okOnly, warningOnly, okAndWarning, neither, totalWindows };
}

function forwardEligibleOw(
  s: CoverageGateStatus[],
  H: number,
  K: number,
): number {
  const n = s.length;
  let eligible = 0;
  for (let i = 0; i < n; i++) {
    const start = i + 1 + H;
    const end = start + K;
    if (end > n) continue;
    let ha = false,
      hb = false;
    for (let j = start; j < end; j++) {
      if (s[j] === "OK") ha = true;
      if (s[j] === "WARNING") hb = true;
      if (ha && hb) break;
    }
    if (ha && hb) eligible++;
  }
  return eligible;
}

function meanIndex(
  s: CoverageGateStatus[],
  st: CoverageGateStatus,
): number | null {
  const idx: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === st) idx.push(i);
  }
  if (idx.length === 0) return null;
  return idx.reduce((a, b) => a + b, 0) / idx.length;
}

function halfShares(
  s: CoverageGateStatus[],
  st: CoverageGateStatus,
): { firstHalf: number; secondHalf: number } {
  const n = s.length;
  const mid = Math.floor(n / 2);
  let f = 0,
    sec = 0;
  for (let i = 0; i < n; i++) {
    if (s[i] !== st) continue;
    if (i < mid) f++;
    else sec++;
  }
  return { firstHalf: f, secondHalf: sec };
}

function main() {
  const argv = process.argv.slice(2);
  let minRows = 1000;
  let W = 25;
  for (const a of argv) {
    if (a.startsWith("--min-rows="))
      minRows = parseInt(a.slice("--min-rows=".length), 10) || 1000;
    if (a.startsWith("--window="))
      W = parseInt(a.slice("--window=".length), 10) || 25;
  }

  const history = buildHistory(minRows);
  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;
  const comparisons = history.comparisons;
  const n = comparisons.length;

  const rowFinal: CoverageGateStatus[] = [];
  const rowBase: CoverageGateStatus[] = [];

  for (let i = 0; i < n; i++) {
    const prefix: CalibrationValidationHistory = {
      comparisons: comparisons.slice(0, i),
    };
    const cov = analyzeCalibrationDatasetCoverage(prefix, th);
    rowBase.push(coverageGateScalarBaseStatus(cov));
    rowFinal.push(evaluateCalibrationCoverageGate(cov).status);
  }

  const trans = countTransitions(rowFinal);
  const streaks = longestStreaks(rowFinal);
  const okRuns = runLengths(rowFinal, "OK");
  const warnRuns = runLengths(rowFinal, "WARNING");
  const okFollow = countFollowWithin(rowFinal, "OK", "WARNING", W);
  const warnFollow = countFollowWithin(rowFinal, "WARNING", "OK", W);
  const win = slidingWindowOwBreakdown(rowFinal, W);
  const forwardOw = forwardEligibleOw(rowFinal, 0, W);

  const baseOw = forwardEligibleOw(rowBase, 0, W);

  const modFromOk: Record<string, number> = {
    OK: 0,
    WARNING: 0,
    BLOCK: 0,
    STRONG: 0,
  };
  const modFromWarn: Record<string, number> = {
    OK: 0,
    WARNING: 0,
    BLOCK: 0,
    STRONG: 0,
  };
  for (let i = 0; i < n; i++) {
    const b = rowBase[i]!;
    const f = rowFinal[i]!;
    if (b === "OK") modFromOk[f] = (modFromOk[f] ?? 0) + 1;
    if (b === "WARNING") modFromWarn[f] = (modFromWarn[f] ?? 0) + 1;
  }

  const meanOk = meanIndex(rowFinal, "OK");
  const meanWarn = meanIndex(rowFinal, "WARNING");
  const shareOk = halfShares(rowFinal, "OK");
  const shareW = halfShares(rowFinal, "WARNING");
  const idxOk = rowFinal.map((s, i) => (s === "OK" ? i : -1)).filter((x) => x >= 0);
  const idxW = rowFinal
    .map((s, i) => (s === "WARNING" ? i : -1))
    .filter((x) => x >= 0);
  const firstOk = idxOk.length ? Math.min(...idxOk) : null;
  const lastOk = idxOk.length ? Math.max(...idxOk) : null;
  const firstW = idxW.length ? Math.min(...idxW) : null;
  const lastW = idxW.length ? Math.max(...idxW) : null;
  let overlapSpan: number | null = null;
  if (
    firstOk != null &&
    lastOk != null &&
    firstW != null &&
    lastW != null
  ) {
    const lo = Math.max(firstOk, firstW);
    const hi = Math.min(lastOk, lastW);
    overlapSpan = Math.max(0, hi - lo + 1);
  }

  const winBase = slidingWindowOwBreakdown(rowBase, W);

  const scalarBaseCounts: Record<CoverageGateStatus, number> = {
    BLOCK: 0,
    WARNING: 0,
    OK: 0,
    STRONG: 0,
  };
  for (const b of rowBase) scalarBaseCounts[b]++;

  const transitionSummary = {
    nextRowMatrix: trans,
    longestStreaks: streaks,
    okThenWarningWithinW_rows: {
      windowSize: W,
      okAnchors: okFollow.anchors,
      okAnchorsWithWarningInNextW: okFollow.withTargetWithinW,
      shareOfOkAnchors:
        okFollow.anchors > 0
          ? okFollow.withTargetWithinW / okFollow.anchors
          : null,
    },
    warningThenOkWithinW_rows: {
      warningAnchors: warnFollow.anchors,
      warningAnchorsWithOkInNextW: warnFollow.withTargetWithinW,
      shareOfWarningAnchors:
        warnFollow.anchors > 0
          ? warnFollow.withTargetWithinW / warnFollow.anchors
          : null,
    },
    forwardPreflightStyle_eligibleOwIndices_H0_K25: forwardOw,
    sameMetric_onScalarBaseSequence: baseOw,
    temporalPhasing: {
      meanIndex_final: { OK: meanOk, WARNING: meanWarn },
      firstLastIndex_final: {
        OK: { first: firstOk, last: lastOk },
        WARNING: { first: firstW, last: lastW },
      },
      indexRangeOverlapSpan_whereBothStatusesExist: overlapSpan,
      halfSplitCounts_final: { OK: shareOk, WARNING: shareW },
      okRunCount: okRuns.length,
      longestOkRun: okRuns.length ? Math.max(...okRuns) : 0,
    },
  };

  const runLengthSummary = {
    OK: summarizeRuns(okRuns),
    WARNING: summarizeRuns(warnRuns),
  };

  const windowSummary = {
    windowLength: W,
    ...win,
    sliding_onScalarBase_sameW: {
      okOnly: winBase.okOnly,
      warningOnly: winBase.warningOnly,
      okAndWarning: winBase.okAndWarning,
      neither: winBase.neither,
    },
  };

  const modifierDecomposition = {
    scalarBaseCounts,
    baseOK_to_final: modFromOk,
    baseWARNING_to_final: modFromWarn,
    forwardOw_eligible_scalarBaseVsFinal: {
      scalarBaseEligible: baseOw,
      finalEligible: forwardOw,
      deltaFinalMinusBase: forwardOw - baseOw,
    },
    note:
      "Most final WARNING rows come from scalar STRONG downgraded by modifiers; baseWARNING_to_final only counts rows whose scalar band was already WARNING.",
  };

  const owDelta = Math.abs(forwardOw - baseOw);
  const modifierIrrelevantForOw = owDelta <= 1;
  const okSingleEra =
    okRuns.length === 1 && okRuns[0]! >= 50 && okFollow.withTargetWithinW === 0;
  const separatedMeans =
    meanOk != null &&
    meanWarn != null &&
    Math.abs(meanOk - meanWarn) > 100;

  let dominantCause: string;
  if (!modifierIrrelevantForOw) {
    dominantCause = "modifier-driven separation";
  } else if (okSingleEra && separatedMeans && forwardOw < 25) {
    dominantCause = "separate temporal clusters";
  } else if (baseOw < 10 && winBase.okAndWarning < 10) {
    dominantCause = "still structurally unmeasurable under current gate";
  } else {
    dominantCause = "history ordering artifact";
  }

  const rootCause =
    dominantCause === "modifier-driven separation"
      ? "Final gate track diverges from the scalar track in ways that change forward-window OW eligibility; modifiers are not neutral for co-occurrence."
      : dominantCause === "separate temporal clusters"
        ? "OK sits in one long early contiguous run while WARNING mass lives in other index bands; forward views from OK anchors almost never reach a WARNING row within 25 steps, and scalar OW eligibility matches final (modifiers are not the separator)."
        : dominantCause === "history ordering artifact"
          ? "Deterministic cyclic pair sequencing produces low local mixing between statuses along the prefix path."
          : "Scalar-only forward OW count is already below the preflight floor; threshold mass does not translate into co-occurring labels at the validation horizon.";

  const oneClearFixDirection =
    dominantCause === "modifier-driven separation"
      ? "After scalar OW is healthy, re-evaluate modifier ordering and thresholds; until then treat modifier changes as secondary."
      : dominantCause === "separate temporal clusters"
        ? "Alter the comparison stream so OK and WARNING can appear in the same local index band (interleaving or stratified pairs)—not another scalar retune."
        : dominantCause === "history ordering artifact"
          ? "Change the ordered-pair construction rule for export history so the status path is not a single low-mixing orbit."
          : "Treat OW preflight as requiring a different window definition or longer K; do not expect more batch rows alone to fix co-occurrence.";

  const out = {
    transitionSummary,
    runLengthSummary,
    windowSummary,
    modifierDecomposition,
    rootCause,
    dominantCause,
    oneClearFixDirection,
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
