/**
 * Uncertainty hint'lerin gelecekteki (ileri pencere) sonuçlarla uyumunu ölçer.
 * Prefix-gate mantığı analyzeCoverageGateEffectiveness ile uyumludur.
 */

import { analyzeCalibrationDatasetCoverage } from "./analyzeCalibrationDatasetCoverage";
import {
  applyReleaseDecisionWithCoverageGate,
  computeCalibrationCoverageImpact,
  evaluateCalibrationCoverageGate,
  type CalibrationCoverageGateEvaluation,
  type CoverageGateStatus,
} from "./calibrationCoverageGate";
import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import { decideCalibrationWinner } from "./calibrationDeploymentDecision";
import type { DecisionConfidenceLevel } from "./calibrationDeploymentDecision";
import {
  computeProportionDifferenceUncertainty,
  intervalsOverlap,
  type ProportionDifferenceUncertainty,
  type ProportionSignificanceHint,
} from "./analyzeCoverageGateEffectiveness";
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";
import {
  isDeployPredicted,
  isFalseNegative,
  isFalsePositive,
  predictionMatchesHindsight,
} from "./replayCalibrationDecisions";

const LABELS = {
  sw: "STRONG vs WARNING (win rate)",
  ow: "OK vs WARNING (win rate)",
  hl: "high vs low (gated match rate)",
} as const;

const STATUSES: CoverageGateStatus[] = ["BLOCK", "WARNING", "OK", "STRONG"];

export interface UncertaintyValidationOptions {
  forwardHorizonSkip: number;
  forwardWindowSize: number;
  outcomeEpsilon: number;
  harmfulOutcomeThreshold: number;
  matterMagnitudeThreshold: number;
  requireConsistencyForMatter: boolean;
}

export const DEFAULT_UNCERTAINTY_VALIDATION_OPTIONS: UncertaintyValidationOptions =
  {
    forwardHorizonSkip: 0,
    forwardWindowSize: 25,
    outcomeEpsilon: 0.02,
    harmfulOutcomeThreshold: 0.05,
    matterMagnitudeThreshold: 0.04,
    requireConsistencyForMatter: true,
  };

export interface HintSliceMetrics {
  hint: ProportionSignificanceHint;
  count: number;
  directionCorrectCount: number;
  directionCorrectRate: number | null;
  effectiveCorrectCount: number;
  effectiveCorrectRate: number | null;
  meanOutcome: number | null;
  meanAbsOutcome: number | null;
}

export interface ComparisonValidationAggregate {
  label: string;
  sampleCount: number;
  skippedNoOutcome: number;
  byHint: Record<ProportionSignificanceHint, HintSliceMetrics>;
  spearmanDeltaOutcome: number | null;
  rankAlignmentNote: string;
}

export interface OperatorRuleThresholds {
  trustGateMinLikelyRealCorrectRate: number;
  killSwitchMaxFalseConfidenceRate: number;
  suppressionMaxIgnoredButWouldMatterRate: number;
  dangerMinHarmfulConfidenceRate: number;
}

export const DEFAULT_OPERATOR_RULE_THRESHOLDS: OperatorRuleThresholds = {
  trustGateMinLikelyRealCorrectRate: 0.55,
  killSwitchMaxFalseConfidenceRate: 0.35,
  suppressionMaxIgnoredButWouldMatterRate: 0.1,
  dangerMinHarmfulConfidenceRate: 0.2,
};

export interface OperatorRulesEvaluation {
  rule1TrustGateHideSummary: boolean;
  rule2KillSwitchDowngradeHints: boolean;
  rule3SuppressionVeryUncertainValid: boolean;
  rule4DangerRedFlag: boolean;
  thresholds: OperatorRuleThresholds;
  notes: string[];
}

export interface SnapshotValidationRow {
  index: number;
  mostReliableLabel: string | null;
  reliableDeltaSign: number | null;
  futureOutcomeForReliable: number | null;
  reliableDirectionMatch: boolean | null;
}

export interface UncertaintyHintValidationResult {
  generatedAt: string;
  totalComparisons: number;
  options: UncertaintyValidationOptions;
  overall: {
    likelyRealCount: number;
    likelyRealCorrectRate: number | null;
    likelyRealEffectiveCorrectRate: number | null;
    likelyRealMeanOutcome: number | null;
    uncertainCount: number;
    uncertainCorrectRate: number | null;
    uncertainMeanOutcome: number | null;
    veryUncertainCount: number;
    veryUncertainCorrectRate: number | null;
    veryUncertainMeanOutcome: number | null;
    falseConfidenceRate: number | null;
    harmfulConfidenceRate: number | null;
    ignoredButWouldMatterRate: number | null;
    ignoredButWouldMatterCount: number;
    ignoredButWouldMatterDenominator: number;
  };
  byComparison: ComparisonValidationAggregate[];
  snapshotValidation: {
    rows: SnapshotValidationRow[];
    reliableMisleadingCount: number;
    reliableEvaluated: number;
  };
  operatorRules: OperatorRulesEvaluation;
  scenarioHint: "ideal" | "hints_useless" | "actively_harmful" | "insufficient_data";
}

export type SegCell = {
  n: number;
  match: number;
  deploy: number;
  deployMatch: number;
  fp: number;
  fn: number;
};

function initSeg(): Record<CoverageGateStatus, SegCell> {
  const z = (): SegCell => ({
    n: 0,
    match: 0,
    deploy: 0,
    deployMatch: 0,
    fp: 0,
    fn: 0,
  });
  return {
    BLOCK: z(),
    WARNING: z(),
    OK: z(),
    STRONG: z(),
  };
}

function cloneSeg(
  seg: Record<CoverageGateStatus, SegCell>,
): Record<CoverageGateStatus, SegCell> {
  const out = initSeg();
  for (const s of STATUSES) {
    out[s] = { ...seg[s]! };
  }
  return out;
}

const CONF_LEVELS: DecisionConfidenceLevel[] = [
  "high",
  "medium",
  "low",
  "none",
];

function initConf(): Record<
  DecisionConfidenceLevel,
  { n: number; match: number }
> {
  const o: Record<
    DecisionConfidenceLevel,
    { n: number; match: number }
  > = {
    high: { n: 0, match: 0 },
    medium: { n: 0, match: 0 },
    low: { n: 0, match: 0 },
    none: { n: 0, match: 0 },
  };
  return o;
}

function cloneConf(
  c: Record<DecisionConfidenceLevel, { n: number; match: number }>,
): Record<DecisionConfidenceLevel, { n: number; match: number }> {
  const o = initConf();
  for (const k of CONF_LEVELS) {
    o[k] = { ...c[k]! };
  }
  return o;
}

function forwardStatusWinRateDelta(
  rowStatus: CoverageGateStatus[],
  rowMatch: boolean[],
  start: number,
  end: number,
  a: CoverageGateStatus,
  b: CoverageGateStatus,
): { outcome: number | null; nA: number; nB: number } {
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
  if (na === 0 || nb === 0) return { outcome: null, nA: na, nB: nb };
  return { outcome: ka / na - kb / nb, nA: na, nB: nb };
}

function forwardConfMatchDelta(
  rowConf: DecisionConfidenceLevel[],
  rowMatch: boolean[],
  start: number,
  end: number,
  ca: DecisionConfidenceLevel,
  cb: DecisionConfidenceLevel,
): { outcome: number | null; nA: number; nB: number } {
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
  if (na === 0 || nb === 0) return { outcome: null, nA: na, nB: nb };
  return { outcome: ka / na - kb / nb, nA: na, nB: nb };
}

function spearmanRho(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < 4) return null;
  const n = a.length;
  const rank = (xs: number[]): number[] => {
    const idx = xs.map((v, i) => ({ v, i }));
    idx.sort((x, y) => x.v - y.v);
    const r = new Array<number>(n).fill(0);
    let p = 0;
    while (p < n) {
      let q = p + 1;
      while (q < n && idx[q]!.v === idx[p]!.v) q++;
      const avg = (p + 1 + q) / 2;
      for (let k = p; k < q; k++) r[idx[k]!.i] = avg;
      p = q;
    }
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let num = 0,
    da = 0,
    db = 0;
  for (let i = 0; i < n; i++) {
    const xa = ra[i]! - ma;
    const xb = rb[i]! - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da <= 0 || db <= 0) return null;
  return num / Math.sqrt(da * db);
}

function emptyHintSlice(h: ProportionSignificanceHint): HintSliceMetrics {
  return {
    hint: h,
    count: 0,
    directionCorrectCount: 0,
    directionCorrectRate: null,
    effectiveCorrectCount: 0,
    effectiveCorrectRate: null,
    meanOutcome: null,
    meanAbsOutcome: null,
  };
}

type MutableSlice = HintSliceMetrics & {
  _sum: number;
  _sumAbs: number;
};

function pushOutcome(
  slice: MutableSlice,
  outcome: number,
  eps: number,
  directionOk: boolean,
): void {
  slice.count++;
  slice._sum += outcome;
  slice._sumAbs += Math.abs(outcome);
  if (directionOk) slice.directionCorrectCount++;
  if (directionOk && Math.abs(outcome) > eps) slice.effectiveCorrectCount++;
}

function finalizeSlice(slice: MutableSlice): HintSliceMetrics {
  if (slice.count === 0) {
    return {
      hint: slice.hint,
      count: 0,
      directionCorrectCount: 0,
      directionCorrectRate: null,
      effectiveCorrectCount: 0,
      effectiveCorrectRate: null,
      meanOutcome: null,
      meanAbsOutcome: null,
    };
  }
  return {
    hint: slice.hint,
    count: slice.count,
    directionCorrectCount: slice.directionCorrectCount,
    directionCorrectRate: slice.directionCorrectCount / slice.count,
    effectiveCorrectCount: slice.effectiveCorrectCount,
    effectiveCorrectRate: slice.effectiveCorrectCount / slice.count,
    meanOutcome: slice._sum / slice.count,
    meanAbsOutcome: slice._sumAbs / slice.count,
  };
}

function pickReliable(
  comps: (ProportionDifferenceUncertainty | null)[],
): ProportionDifferenceUncertainty | null {
  const likely = comps.filter(
    (c): c is ProportionDifferenceUncertainty =>
      c !== null && c.significanceHint === "likely real",
  );
  if (likely.length === 0) return null;
  return likely.reduce((a, b) =>
    Math.abs(a.delta) >= Math.abs(b.delta) ? a : b,
  );
}

function outcomeForLabel(
  label: string,
  rowStatus: CoverageGateStatus[],
  rowMatch: boolean[],
  rowConf: DecisionConfidenceLevel[],
  start: number,
  end: number,
): { outcome: number | null } {
  if (label === LABELS.sw) {
    return forwardStatusWinRateDelta(
      rowStatus,
      rowMatch,
      start,
      end,
      "STRONG",
      "WARNING",
    );
  }
  if (label === LABELS.ow) {
    return forwardStatusWinRateDelta(
      rowStatus,
      rowMatch,
      start,
      end,
      "OK",
      "WARNING",
    );
  }
  return forwardConfMatchDelta(rowConf, rowMatch, start, end, "high", "low");
}

function halfSplitOutcome(
  label: string,
  rowStatus: CoverageGateStatus[],
  rowMatch: boolean[],
  rowConf: DecisionConfidenceLevel[],
  start: number,
  end: number,
): { a: number | null; b: number | null } {
  const len = end - start;
  if (len < 4) return { a: null, b: null };
  const mid = start + Math.floor(len / 2);
  const o1 = outcomeForLabel(label, rowStatus, rowMatch, rowConf, start, mid);
  const o2 = outcomeForLabel(label, rowStatus, rowMatch, rowConf, mid, end);
  return { a: o1.outcome, b: o2.outcome };
}

export interface UncertaintyValidationSnapshots {
  rowStatus: CoverageGateStatus[];
  rowMatch: boolean[];
  rowConf: DecisionConfidenceLevel[];
  snapshots: Array<{
    seg: Record<CoverageGateStatus, SegCell>;
    conf: Record<DecisionConfidenceLevel, { n: number; match: number }>;
  }>;
}

/** Prefix replay + segment/conf snapshot dizisi (OW hariç üretim metrikleri için ortak). */
export function replayUncertaintyValidationSnapshots(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds,
): UncertaintyValidationSnapshots {
  const comparisons = history.comparisons;
  const n = comparisons.length;
  const rowStatus: CoverageGateStatus[] = [];
  const rowMatch: boolean[] = [];
  const rowConf: DecisionConfidenceLevel[] = [];
  const segAccum = initSeg();
  const confAccum = initConf();
  const snapshots: UncertaintyValidationSnapshots["snapshots"] = [];

  for (let i = 0; i < n; i++) {
    const h = comparisons[i]!;
    const prefix: CalibrationValidationHistory = {
      comparisons: comparisons.slice(0, i),
    };
    const covPrefix = analyzeCalibrationDatasetCoverage(prefix, thresholds);
    const gate: CalibrationCoverageGateEvaluation =
      evaluateCalibrationCoverageGate(covPrefix);
    const payload = compareCalibrationBatches(h.batchA, h.batchB, thresholds);
    const base = decideCalibrationWinner(payload, thresholds);
    const gated = applyReleaseDecisionWithCoverageGate(base, gate);
    void computeCalibrationCoverageImpact(base, gated);

    const status = gate.status;
    const match = predictionMatchesHindsight(
      gated.decision,
      h.hindsightOptimal,
    );
    const fp = isFalsePositive(gated.decision, h.hindsightOptimal);
    const fn = isFalseNegative(gated.decision, h.hindsightOptimal);
    const deploy = isDeployPredicted(gated.decision);
    const deployMatch =
      deploy &&
      ((h.hindsightOptimal === "deploy_a" && gated.decision === "DEPLOY_A") ||
        (h.hindsightOptimal === "deploy_b" && gated.decision === "DEPLOY_B"));

    const acc = segAccum[status];
    acc.n++;
    if (match) acc.match++;
    if (deploy) acc.deploy++;
    if (deployMatch) acc.deployMatch++;
    if (fp) acc.fp++;
    if (fn) acc.fn++;

    const conf = gated.confidence;
    confAccum[conf].n++;
    if (match) confAccum[conf].match++;

    rowStatus.push(status);
    rowMatch.push(match);
    rowConf.push(conf);

    snapshots.push({
      seg: cloneSeg(segAccum),
      conf: cloneConf(confAccum),
    });
  }

  return { rowStatus, rowMatch, rowConf, snapshots };
}

export function validateUncertaintyHintPredictiveness(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
  options: UncertaintyValidationOptions = DEFAULT_UNCERTAINTY_VALIDATION_OPTIONS,
  operatorThresholds: OperatorRuleThresholds = DEFAULT_OPERATOR_RULE_THRESHOLDS,
): UncertaintyHintValidationResult {
  const comparisons = history.comparisons;
  const n = comparisons.length;
  const H = options.forwardHorizonSkip;
  const K = options.forwardWindowSize;
  const eps = options.outcomeEpsilon;
  const harmfulT = options.harmfulOutcomeThreshold;
  const matterT = options.matterMagnitudeThreshold;

  const { rowStatus, rowMatch, rowConf, snapshots } =
    replayUncertaintyValidationSnapshots(history, thresholds);

  const mkSlices = (): Record<ProportionSignificanceHint, MutableSlice> => ({
    "likely real": {
      ...emptyHintSlice("likely real"),
      _sum: 0,
      _sumAbs: 0,
    },
    uncertain: { ...emptyHintSlice("uncertain"), _sum: 0, _sumAbs: 0 },
    "very uncertain": {
      ...emptyHintSlice("very uncertain"),
      _sum: 0,
      _sumAbs: 0,
    },
  });

  type AggBucket = {
    label: string;
    slices: Record<ProportionSignificanceHint, MutableSlice>;
    skipped: number;
  };
  const aggSW: AggBucket = { label: LABELS.sw, slices: mkSlices(), skipped: 0 };
  const aggOW: AggBucket = { label: LABELS.ow, slices: mkSlices(), skipped: 0 };
  const aggHL: AggBucket = { label: LABELS.hl, slices: mkSlices(), skipped: 0 };

  const swDeltas: number[] = [];
  const swOutcomes: number[] = [];

  let falseConfidenceCount = 0;
  let likelyRealForHarmful = 0;
  let harmfulConfidenceCount = 0;

  let ignoredMatterCount = 0;
  let ignoredMatterDenom = 0;

  const snapshotRows: SnapshotValidationRow[] = [];
  let reliableMisleading = 0;
  let reliableEvaluated = 0;

  const poolLikely: MutableSlice = {
    ...emptyHintSlice("likely real"),
    _sum: 0,
    _sumAbs: 0,
  };
  const poolUncertain: MutableSlice = {
    ...emptyHintSlice("uncertain"),
    _sum: 0,
    _sumAbs: 0,
  };
  const poolVery: MutableSlice = {
    ...emptyHintSlice("very uncertain"),
    _sum: 0,
    _sumAbs: 0,
  };

  for (let i = 0; i < n; i++) {
    const { seg: s, conf: c } = snapshots[i]!;
    const pcSW = computeProportionDifferenceUncertainty(
      LABELS.sw,
      s.STRONG.match,
      s.STRONG.n,
      s.WARNING.match,
      s.WARNING.n,
    );
    const pcOW = computeProportionDifferenceUncertainty(
      LABELS.ow,
      s.OK.match,
      s.OK.n,
      s.WARNING.match,
      s.WARNING.n,
    );
    const pcHL = computeProportionDifferenceUncertainty(
      LABELS.hl,
      c.high.match,
      c.high.n,
      c.low.match,
      c.low.n,
    );

    const forwardStart = i + 1 + H;
    const forwardEnd = forwardStart + K;

    const processOne = (
      pc: ProportionDifferenceUncertainty | null,
      target: AggBucket,
    ): void => {
      if (!pc) {
        target.skipped++;
        return;
      }
      if (forwardEnd > n) {
        target.skipped++;
        return;
      }
      const { outcome } = outcomeForLabel(
        pc.label,
        rowStatus,
        rowMatch,
        rowConf,
        forwardStart,
        forwardEnd,
      );
      if (outcome === null) {
        target.skipped++;
        return;
      }
      const hint = pc.significanceHint;
      const slice = target.slices[hint];
      const dirOk =
        Math.sign(pc.delta) === Math.sign(outcome) ||
        (pc.delta === 0 && outcome === 0);
      pushOutcome(slice, outcome, eps, dirOk);

      if (hint === "likely real") {
        likelyRealForHarmful++;
        if (!dirOk) falseConfidenceCount++;
        if (outcome < -harmfulT) harmfulConfidenceCount++;
        pushOutcome(poolLikely, outcome, eps, dirOk);
      } else if (hint === "uncertain") {
        pushOutcome(poolUncertain, outcome, eps, dirOk);
      } else {
        pushOutcome(poolVery, outcome, eps, dirOk);
      }

      if (hint === "very uncertain") {
        ignoredMatterDenom++;
        const halves = halfSplitOutcome(
          pc.label,
          rowStatus,
          rowMatch,
          rowConf,
          forwardStart,
          forwardEnd,
        );
        const magOk = Math.abs(outcome) > matterT;
        let consistencyOk = true;
        if (
          options.requireConsistencyForMatter &&
          halves.a !== null &&
          halves.b !== null
        ) {
          consistencyOk =
            Math.sign(halves.a) === Math.sign(halves.b) &&
            halves.a !== 0 &&
            halves.b !== 0;
        }
        if (magOk && (!options.requireConsistencyForMatter || consistencyOk)) {
          ignoredMatterCount++;
        }
      }
    };

    const swFwd = forwardStatusWinRateDelta(
      rowStatus,
      rowMatch,
      forwardStart,
      forwardEnd,
      "STRONG",
      "WARNING",
    );
    if (pcSW && forwardEnd <= n && swFwd.outcome !== null) {
      swDeltas.push(pcSW.delta);
      swOutcomes.push(swFwd.outcome);
    }

    processOne(pcSW, aggSW);
    processOne(pcOW, aggOW);
    processOne(pcHL, aggHL);

    if (forwardEnd <= n) {
      /** Snapshot “en güvenilir”: yalnızca üretim kanalları (OW araştırma, ölçüm kapısı değil). */
      const reliable = pickReliable([pcSW, pcHL]);
      if (reliable) {
        const { outcome } = outcomeForLabel(
          reliable.label,
          rowStatus,
          rowMatch,
          rowConf,
          forwardStart,
          forwardEnd,
        );
        if (outcome !== null) {
          reliableEvaluated++;
          const matchDir =
            Math.sign(reliable.delta) === Math.sign(outcome) ||
            (reliable.delta === 0 && outcome === 0);
          if (!matchDir) reliableMisleading++;
          snapshotRows.push({
            index: i,
            mostReliableLabel: reliable.label,
            reliableDeltaSign: Math.sign(reliable.delta),
            futureOutcomeForReliable: outcome,
            reliableDirectionMatch: matchDir,
          });
        }
      }
    }
  }

  const finalizeAgg = (
    label: string,
    agg: AggBucket,
    deltas: number[],
    outcomes: number[],
  ): ComparisonValidationAggregate => {
    const rho =
      label === LABELS.sw && deltas.length >= 4
        ? spearmanRho(deltas, outcomes)
        : null;
    let note: string;
    if (label === LABELS.sw) {
      note =
        rho === null
          ? "Spearman yok (yeterli STRONG/WARNING çifti yok veya K çok küçük)."
          : `STRONG↔WARNING: Δ ile ileri pencere outcome sıralaması Spearman ρ=${rho.toFixed(3)}.`;
    } else if (label === LABELS.ow) {
      note =
        "OK vs WARNING: not operationally measurable under current forward-window geometry; descriptive/research only, not a production validation gate.";
    } else {
      note =
        "high vs low confidence: production validation channel; Spearman ana satır STRONG↔WARNING ile.";
    }
    return {
      label,
      sampleCount:
        agg.slices["likely real"].count +
        agg.slices.uncertain.count +
        agg.slices["very uncertain"].count,
      skippedNoOutcome: agg.skipped,
      byHint: {
        "likely real": finalizeSlice(agg.slices["likely real"]),
        uncertain: finalizeSlice(agg.slices.uncertain),
        "very uncertain": finalizeSlice(agg.slices["very uncertain"]),
      },
      spearmanDeltaOutcome: label === LABELS.sw ? rho : null,
      rankAlignmentNote: note,
    };
  };

  const byComparison: ComparisonValidationAggregate[] = [
    finalizeAgg(LABELS.sw, aggSW, swDeltas, swOutcomes),
    finalizeAgg(LABELS.ow, aggOW, [], []),
    finalizeAgg(LABELS.hl, aggHL, [], []),
  ];

  const lr = finalizeSlice(poolLikely);
  const unc = finalizeSlice(poolUncertain);
  const vu = finalizeSlice(poolVery);

  const falseConfidenceRate =
    likelyRealForHarmful > 0 ? falseConfidenceCount / likelyRealForHarmful : null;
  const harmfulConfidenceRate =
    likelyRealForHarmful > 0 ? harmfulConfidenceCount / likelyRealForHarmful : null;
  const ignoredButWouldMatterRate =
    ignoredMatterDenom > 0 ? ignoredMatterCount / ignoredMatterDenom : null;

  const opNotes: string[] = [];
  const rule1 =
    lr.directionCorrectRate !== null &&
    lr.directionCorrectRate < operatorThresholds.trustGateMinLikelyRealCorrectRate;
  const rule2 =
    falseConfidenceRate !== null &&
    falseConfidenceRate > operatorThresholds.killSwitchMaxFalseConfidenceRate;
  const rule3 =
    ignoredButWouldMatterRate !== null &&
    ignoredButWouldMatterRate <=
      operatorThresholds.suppressionMaxIgnoredButWouldMatterRate;
  const rule4 =
    harmfulConfidenceRate !== null &&
    harmfulConfidenceRate >= operatorThresholds.dangerMinHarmfulConfidenceRate;
  if (rule1)
    opNotes.push(
      `Trust Gate: likely real yön doğruluğu <%${(operatorThresholds.trustGateMinLikelyRealCorrectRate * 100).toFixed(0)} — karşılaştırma özetini gizle veya uyarıyla göster.`,
    );
  if (rule2)
    opNotes.push(
      `Kill switch: false-confidence oranı >%${(operatorThresholds.killSwitchMaxFalseConfidenceRate * 100).toFixed(0)} — tüm hintleri fiilen uncertain seviyesine indir.`,
    );
  if (rule3)
    opNotes.push(
      `Suppression: very uncertain yok sayıldığında kaçan anlamlı sinyal oranı düşük — bastırmaya devam güvenli.`,
    );
  if (rule4)
    opNotes.push(
      `Danger: zararlı güven (likely real + güçlü negatif outcome) yüksek — kırmızı bayrak.`,
    );

  let scenarioHint: UncertaintyHintValidationResult["scenarioHint"] =
    "insufficient_data";
  const totalHint =
    (lr.count ?? 0) + (unc.count ?? 0) + (vu.count ?? 0);
  if (totalHint < 30) {
    scenarioHint = "insufficient_data";
  } else if (
    lr.meanOutcome !== null &&
    lr.meanOutcome <= 0 &&
    harmfulConfidenceRate !== null &&
    harmfulConfidenceRate > 0.15
  ) {
    scenarioHint = "actively_harmful";
  } else if (
    lr.directionCorrectRate !== null &&
    unc.directionCorrectRate !== null &&
    Math.abs(lr.directionCorrectRate - unc.directionCorrectRate) < 0.05
  ) {
    scenarioHint = "hints_useless";
  } else if (
    lr.directionCorrectRate !== null &&
    lr.directionCorrectRate >= 0.6 &&
    lr.meanOutcome !== null &&
    lr.meanOutcome > 0
  ) {
    scenarioHint = "ideal";
  } else {
    scenarioHint = "hints_useless";
  }

  return {
    generatedAt: new Date().toISOString(),
    totalComparisons: n,
    options,
    overall: {
      likelyRealCount: lr.count,
      likelyRealCorrectRate: lr.directionCorrectRate,
      likelyRealEffectiveCorrectRate: lr.effectiveCorrectRate,
      likelyRealMeanOutcome: lr.meanOutcome,
      uncertainCount: unc.count,
      uncertainCorrectRate: unc.directionCorrectRate,
      uncertainMeanOutcome: unc.meanOutcome,
      veryUncertainCount: vu.count,
      veryUncertainCorrectRate: vu.directionCorrectRate,
      veryUncertainMeanOutcome: vu.meanOutcome,
      falseConfidenceRate,
      harmfulConfidenceRate,
      ignoredButWouldMatterRate,
      ignoredButWouldMatterCount: ignoredMatterCount,
      ignoredButWouldMatterDenominator: ignoredMatterDenom,
    },
    byComparison,
    snapshotValidation: {
      rows: snapshotRows,
      reliableMisleadingCount: reliableMisleading,
      reliableEvaluated,
    },
    operatorRules: {
      rule1TrustGateHideSummary: rule1,
      rule2KillSwitchDowngradeHints: rule2,
      rule3SuppressionVeryUncertainValid: rule3,
      rule4DangerRedFlag: rule4,
      thresholds: operatorThresholds,
      notes: opNotes,
    },
    scenarioHint,
  };
}

/** Yön isabeti birikimi (ileri pencere) */
type DirAcc = { correct: number; total: number };

function dirAcc(): DirAcc {
  return { correct: 0, total: 0 };
}

function dirAdd(acc: DirAcc, dirOk: boolean): void {
  acc.total++;
  if (dirOk) acc.correct++;
}

function dirRate(acc: DirAcc): number | null {
  return acc.total > 0 ? acc.correct / acc.total : null;
}

export interface ProductionScopeHlSection {
  /** Birincil operasyonel uncertainty sinyali */
  sectionRole: "primary operational uncertainty signal";
  hlLikelyRealCount: number;
  hlLikelyRealCorrectRate: number | null;
  hlUncertainCount: number;
  hlUncertainCorrectRate: number | null;
  hlTotal: number;
  /** Tüm HL ileri pencereleri (kıyas uyarısı: SW ile doğrudan kıyaslanmaz) */
  hlAggregateCorrectRate: number | null;
}

export interface ProductionScopeSwSection {
  /** Yapısal / destekleyici sinyal */
  sectionRole: "structural/supporting signal";
  caution:
    "mostly uncertain / overlap-driven unless likely-real sample is sufficient";
  swLikelyRealCount: number;
  swLikelyRealCorrectRate: number | null;
  swUncertainCount: number;
  swUncertainCorrectRate: number | null;
  /** minN≥20 ve belirsiz (CI örtüşmesi) SW satırları */
  swOverlapCount: number;
  swOverlapCorrectRate: number | null;
  swTotal: number;
  /**
   * Tüm SW ileri pencereleri — HL ile doğrudan kıyaslanmaz (çoğunlukla uncertain/overlap).
   */
  swAggregateCorrectRateNotComparableToHl: number | null;
}

export interface ProductionScopePooledSection {
  /** SW+HL birleşik üretim havuzu */
  sectionRole: "pooled production (SW+HL)";
  productionLikelyRealCount: number;
  productionLikelyRealCorrectRate: number | null;
  productionLikelyRealEffectiveCorrectRate: number | null;
  productionUncertainCount: number;
  productionUncertainCorrectRate: number | null;
  productionVeryUncertainCount: number;
  productionFalseConfidenceRate: number | null;
  productionMeanOutcome: number | null;
  productionHarmfulConfidenceRate: number | null;
}

export interface ProductionScopeUncertaintyQualityResult {
  hl: ProductionScopeHlSection;
  sw: ProductionScopeSwSection;
  pooled: ProductionScopePooledSection;
  /** SW likely-real örneklem uyarısı (ör. n&lt;30) */
  swLikelyRealSampleWarning: string | null;
  systemState: "WORKING" | "USELESS" | "DANGEROUS" | "NOT_MEASURABLE";
  oneLineVerdict: string;
}

/**
 * Yalnızca STRONG↔WARNING ve high↔low (OW yok) üzerinden üretim kapsamı uncertainty kalitesi.
 */
export function computeProductionScopeUncertaintyQuality(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
  options: UncertaintyValidationOptions = DEFAULT_UNCERTAINTY_VALIDATION_OPTIONS,
): ProductionScopeUncertaintyQualityResult {
  const { rowStatus, rowMatch, rowConf, snapshots } =
    replayUncertaintyValidationSnapshots(history, thresholds);
  const n = history.comparisons.length;
  const H = options.forwardHorizonSkip;
  const K = options.forwardWindowSize;
  const eps = options.outcomeEpsilon;
  const harmfulT = options.harmfulOutcomeThreshold;

  const prodLikely: MutableSlice = {
    ...emptyHintSlice("likely real"),
    _sum: 0,
    _sumAbs: 0,
  };
  const prodUncertain: MutableSlice = {
    ...emptyHintSlice("uncertain"),
    _sum: 0,
    _sumAbs: 0,
  };
  const prodVery: MutableSlice = {
    ...emptyHintSlice("very uncertain"),
    _sum: 0,
    _sumAbs: 0,
  };

  const hlLikely = dirAcc();
  const hlUncertain = dirAcc();
  const swLikely = dirAcc();
  const swUncertain = dirAcc();
  const swOverlap = dirAcc();

  let swTotal = 0,
    swCorrect = 0;
  let hlTotal = 0,
    hlCorrect = 0;
  let falseConfProd = 0;
  let likelyRealProd = 0;
  let harmfulProd = 0;

  for (let i = 0; i < n; i++) {
    const { seg: s, conf: c } = snapshots[i]!;
    const pcSW = computeProportionDifferenceUncertainty(
      LABELS.sw,
      s.STRONG.match,
      s.STRONG.n,
      s.WARNING.match,
      s.WARNING.n,
    );
    const pcHL = computeProportionDifferenceUncertainty(
      LABELS.hl,
      c.high.match,
      c.high.n,
      c.low.match,
      c.low.n,
    );

    const forwardStart = i + 1 + H;
    const forwardEnd = forwardStart + K;

    const processProd = (
      pc: ProportionDifferenceUncertainty | null,
      target: "sw" | "hl",
    ): void => {
      if (!pc) return;
      if (forwardEnd > n) return;
      const { outcome } = outcomeForLabel(
        pc.label,
        rowStatus,
        rowMatch,
        rowConf,
        forwardStart,
        forwardEnd,
      );
      if (outcome === null) return;
      const dirOk =
        Math.sign(pc.delta) === Math.sign(outcome) ||
        (pc.delta === 0 && outcome === 0);
      if (target === "sw") {
        swTotal++;
        if (dirOk) swCorrect++;
      } else {
        hlTotal++;
        if (dirOk) hlCorrect++;
      }
      const hint = pc.significanceHint;
      const minN = Math.min(pc.nA, pc.nB);
      if (target === "hl") {
        if (hint === "likely real") dirAdd(hlLikely, dirOk);
        else if (hint === "uncertain") dirAdd(hlUncertain, dirOk);
      } else {
        if (hint === "likely real") dirAdd(swLikely, dirOk);
        else if (hint === "uncertain") {
          dirAdd(swUncertain, dirOk);
          if (
            minN >= 20 &&
            intervalsOverlap(pc.ciA, pc.ciB)
          ) {
            dirAdd(swOverlap, dirOk);
          }
        }
      }
      if (hint === "likely real") {
        likelyRealProd++;
        pushOutcome(prodLikely, outcome, eps, dirOk);
        if (!dirOk) falseConfProd++;
        if (outcome < -harmfulT) harmfulProd++;
      } else if (hint === "uncertain") {
        pushOutcome(prodUncertain, outcome, eps, dirOk);
      } else {
        pushOutcome(prodVery, outcome, eps, dirOk);
      }
    };

    processProd(pcSW, "sw");
    processProd(pcHL, "hl");
  }

  const lr = finalizeSlice(prodLikely);
  const unc = finalizeSlice(prodUncertain);
  const vu = finalizeSlice(prodVery);

  const productionFalseConfidenceRate =
    likelyRealProd > 0 ? falseConfProd / likelyRealProd : null;
  const productionHarmfulConfidenceRate =
    likelyRealProd > 0 ? harmfulProd / likelyRealProd : null;

  const productionEvaluated = lr.count + unc.count + vu.count;

  let systemState: ProductionScopeUncertaintyQualityResult["systemState"] =
    "NOT_MEASURABLE";
  let oneLineVerdict = "";

  if (productionEvaluated === 0) {
    systemState = "NOT_MEASURABLE";
    oneLineVerdict =
      "No production SW/HL forward-window evaluations with outcomes.";
  } else if (lr.count === 0) {
    systemState = "NOT_MEASURABLE";
    oneLineVerdict =
      'No production-scope "likely real" SW/HL observations; cannot score decision quality.';
  } else if (
    productionHarmfulConfidenceRate != null &&
    productionHarmfulConfidenceRate > 0.2
  ) {
    systemState = "DANGEROUS";
    oneLineVerdict =
      "Production likely-real forward outcomes are harmful above the danger rate.";
  } else if (
    lr.directionCorrectRate != null &&
    lr.directionCorrectRate >= 0.6 &&
    lr.meanOutcome != null &&
    lr.meanOutcome > 0 &&
    (productionHarmfulConfidenceRate == null ||
      productionHarmfulConfidenceRate < 0.15) &&
    (unc.directionCorrectRate === null ||
      lr.directionCorrectRate > unc.directionCorrectRate)
  ) {
    systemState = "WORKING";
    oneLineVerdict =
      "Production likely-real beats uncertain on direction and shows positive mean outcome with bounded harm.";
  } else if (lr.meanOutcome != null && lr.meanOutcome <= 0) {
    systemState = "USELESS";
    oneLineVerdict =
      "Production likely-real mean forward outcome is not positive.";
  } else {
    systemState = "USELESS";
    oneLineVerdict =
      "Production uncertainty misses working thresholds (edge vs uncertain, mean outcome, or harm).";
  }

  const swLikelyRealCount = swLikely.total;
  const swLikelyRealSampleWarning =
    swLikelyRealCount > 0 && swLikelyRealCount < 30
      ? `STRONG↔WARNING "likely real" örneklem düşük (n=${swLikelyRealCount}); bu oran HL ile kıyaslanmamalı ve istatistiksel olarak zayıftır.`
      : swLikelyRealCount === 0
        ? 'STRONG↔WARNING için "likely real" satırı yok; SW yalnızca yapısal/destekleyici olarak yorumlanmalıdır.'
        : null;

  return {
    hl: {
      sectionRole: "primary operational uncertainty signal",
      hlLikelyRealCount: hlLikely.total,
      hlLikelyRealCorrectRate: dirRate(hlLikely),
      hlUncertainCount: hlUncertain.total,
      hlUncertainCorrectRate: dirRate(hlUncertain),
      hlTotal,
      hlAggregateCorrectRate: hlTotal > 0 ? hlCorrect / hlTotal : null,
    },
    sw: {
      sectionRole: "structural/supporting signal",
      caution:
        "mostly uncertain / overlap-driven unless likely-real sample is sufficient",
      swLikelyRealCount: swLikely.total,
      swLikelyRealCorrectRate: dirRate(swLikely),
      swUncertainCount: swUncertain.total,
      swUncertainCorrectRate: dirRate(swUncertain),
      swOverlapCount: swOverlap.total,
      swOverlapCorrectRate: dirRate(swOverlap),
      swTotal,
      swAggregateCorrectRateNotComparableToHl:
        swTotal > 0 ? swCorrect / swTotal : null,
    },
    pooled: {
      sectionRole: "pooled production (SW+HL)",
      productionLikelyRealCount: lr.count,
      productionLikelyRealCorrectRate: lr.directionCorrectRate,
      productionLikelyRealEffectiveCorrectRate: lr.effectiveCorrectRate,
      productionUncertainCount: unc.count,
      productionUncertainCorrectRate: unc.directionCorrectRate,
      productionVeryUncertainCount: vu.count,
      productionFalseConfidenceRate,
      productionMeanOutcome: lr.meanOutcome,
      productionHarmfulConfidenceRate,
    },
    swLikelyRealSampleWarning,
    systemState,
    oneLineVerdict,
  };
}
