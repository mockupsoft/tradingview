/**
 * SW vs HL: hint bileşimi, örneklem, yön isabeti.
 * npx tsx scripts/diagnose-sw-vs-hl-uncertainty.ts [--min-rows=1000]
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import {
  computeProportionDifferenceUncertainty,
  intervalsOverlap,
} from "../lib/services/reliability/analyzeCoverageGateEffectiveness";
import type { CoverageGateStatus } from "../lib/services/reliability/calibrationCoverageGate";
import { pickPairSequence } from "../lib/services/reliability/calibrationExportPairOrdering";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import type { DecisionConfidenceLevel } from "../lib/services/reliability/calibrationDeploymentDecision";
import { replayUncertaintyValidationSnapshots } from "../lib/services/reliability/validateUncertaintyHintPredictiveness";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

const LABEL_SW = "STRONG vs WARNING (win rate)";
const LABEL_HL = "high vs low (gated match rate)";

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

function forwardStatusWinRateDelta(
  rowStatus: CoverageGateStatus[],
  rowMatch: boolean[],
  start: number,
  end: number,
  a: CoverageGateStatus,
  b: CoverageGateStatus,
): { outcome: number | null } {
  let ka = 0,
    na = 0,
    kb = 0,
    nb = 0;
  for (let j = start; j < end && j < rowStatus.length; j++) {
    if (rowStatus[j] === a) {
      na++;
      if (rowMatch[j]) ka++;
    }
    if (rowStatus[j] === b) {
      nb++;
      if (rowMatch[j]) kb++;
    }
  }
  if (na === 0 || nb === 0) return { outcome: null };
  return { outcome: ka / na - kb / nb };
}

function forwardConfMatchDelta(
  rowConf: DecisionConfidenceLevel[],
  rowMatch: boolean[],
  start: number,
  end: number,
  ca: DecisionConfidenceLevel,
  cb: DecisionConfidenceLevel,
): { outcome: number | null } {
  let ka = 0,
    na = 0,
    kb = 0,
    nb = 0;
  for (let j = start; j < end && j < rowConf.length; j++) {
    if (rowConf[j] === ca) {
      na++;
      if (rowMatch[j]) ka++;
    }
    if (rowConf[j] === cb) {
      nb++;
      if (rowMatch[j]) kb++;
    }
  }
  if (na === 0 || nb === 0) return { outcome: null };
  return { outcome: ka / na - kb / nb };
}

type Channel = "sw" | "hl";

function swReason(
  minN: number,
  overlap: boolean,
): "very_uncertain" | "uncertain_small_n" | "uncertain_overlap" | "likely_real" {
  if (minN < 10) return "very_uncertain";
  if (minN < 20) return "uncertain_small_n";
  if (overlap) return "uncertain_overlap";
  return "likely_real";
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
  const { rowStatus, rowMatch, rowConf, snapshots } =
    replayUncertaintyValidationSnapshots(history, th);
  const n = comparisons.length;
  const H = 0;
  const K = 25;

  type Acc = {
    total: number;
    correct: number;
    falseConf: number;
    harmful: number;
    sumOutcome: number;
    sumAbsOutcome: number;
  };
  const mk = (): Acc => ({
    total: 0,
    correct: 0,
    falseConf: 0,
    harmful: 0,
    sumOutcome: 0,
    sumAbsOutcome: 0,
  });

  const swByHint: Record<string, Acc> = {
    "likely real": mk(),
    uncertain: mk(),
    "very uncertain": mk(),
  };
  const hlByHint: Record<string, Acc> = {
    "likely real": mk(),
    uncertain: mk(),
    "very uncertain": mk(),
  };

  const swByReason: Record<string, Acc> = {
    very_uncertain: mk(),
    uncertain_small_n: mk(),
    uncertain_overlap: mk(),
    likely_real: mk(),
  };

  let swContradictionDelta = 0;
  let hlContradictionDelta = 0;

  for (let i = 0; i < n; i++) {
    const { seg: s, conf: c } = snapshots[i]!;
    const pcSW = computeProportionDifferenceUncertainty(
      LABEL_SW,
      s.STRONG.match,
      s.STRONG.n,
      s.WARNING.match,
      s.WARNING.n,
    );
    const pcHL = computeProportionDifferenceUncertainty(
      LABEL_HL,
      c.high.match,
      c.high.n,
      c.low.match,
      c.low.n,
    );

    const forwardStart = i + 1 + H;
    const forwardEnd = forwardStart + K;
    if (forwardEnd > n) continue;

    const oSw = forwardStatusWinRateDelta(
      rowStatus,
      rowMatch,
      forwardStart,
      forwardEnd,
      "STRONG",
      "WARNING",
    );
    const oHl = forwardConfMatchDelta(
      rowConf,
      rowMatch,
      forwardStart,
      forwardEnd,
      "high",
      "low",
    );

    const feed = (
      pc: ReturnType<typeof computeProportionDifferenceUncertainty>,
      ch: Channel,
      outcome: number | null,
    ) => {
      if (!pc || outcome === null) return;
      const dirOk =
        Math.sign(pc.delta) === Math.sign(outcome) ||
        (pc.delta === 0 && outcome === 0);
      const hint = pc.significanceHint;
      const acc = ch === "sw" ? swByHint[hint]! : hlByHint[hint]!;
      acc.total++;
      if (dirOk) acc.correct++;
      if (!dirOk && hint === "likely real") acc.falseConf++;
      acc.sumOutcome += outcome;
      acc.sumAbsOutcome += Math.abs(outcome);
      if (hint === "likely real" && outcome < -0.05) acc.harmful++;

      if (ch === "sw") {
        const minN = Math.min(pc.nA, pc.nB);
        const ov = intervalsOverlap(pc.ciA, pc.ciB);
        const reason = swReason(minN, ov);
        const ra = swByReason[reason]!;
        ra.total++;
        if (dirOk) ra.correct++;
        ra.sumOutcome += outcome;
        if (Math.sign(pc.delta) !== Math.sign(outcome) && pc.delta !== 0 && outcome !== 0)
          swContradictionDelta++;
      } else {
        if (Math.sign(pc.delta) !== Math.sign(outcome) && pc.delta !== 0 && outcome !== 0)
          hlContradictionDelta++;
      }
    };

    feed(pcSW, "sw", oSw.outcome);
    feed(pcHL, "hl", oHl.outcome);
  }

  const rate = (a: Acc) =>
    a.total > 0 ? a.correct / a.total : null;
  const mean = (a: Acc) => (a.total > 0 ? a.sumOutcome / a.total : null);

  const out = {
    swByHint: {
      likely_real: { ...swByHint["likely real"], rate: rate(swByHint["likely real"]!) },
      uncertain: { ...swByHint.uncertain, rate: rate(swByHint.uncertain) },
      very_uncertain: {
        ...swByHint["very uncertain"],
        rate: rate(swByHint["very uncertain"]!),
      },
    },
    hlByHint: {
      likely_real: { ...hlByHint["likely real"], rate: rate(hlByHint["likely real"]!) },
      uncertain: { ...hlByHint.uncertain, rate: rate(hlByHint.uncertain) },
      very_uncertain: {
        ...hlByHint["very uncertain"],
        rate: rate(hlByHint["very uncertain"]!),
      },
    },
    swByStructuralReason: Object.fromEntries(
      Object.entries(swByReason).map(([k, v]) => [
        k,
        { total: v.total, correctRate: rate(v), meanOutcome: mean(v) },
      ]),
    ),
    contradictionSignMismatch: {
      sw: swContradictionDelta,
      hl: hlContradictionDelta,
    },
    interpretation: (() => {
      const swT =
        swByHint["likely real"]!.total +
        swByHint.uncertain!.total +
        swByHint["very uncertain"]!.total;
      const hlT =
        hlByHint["likely real"]!.total +
        hlByHint.uncertain!.total +
        hlByHint["very uncertain"]!.total;
      return {
        swShareLikelyReal: swT > 0 ? swByHint["likely real"]!.total / swT : null,
        hlShareLikelyReal: hlT > 0 ? hlByHint["likely real"]!.total / hlT : null,
      };
    })(),
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
