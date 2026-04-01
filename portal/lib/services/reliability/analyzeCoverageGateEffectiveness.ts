import { analyzeCalibrationDatasetCoverage } from "./analyzeCalibrationDatasetCoverage";
import {
  applyReleaseDecisionWithCoverageGate,
  computeCalibrationCoverageImpact,
  evaluateCalibrationCoverageGate,
  type CalibrationCoverageGateEvaluation,
  type CalibrationCoverageImpact,
  type CoverageGateStatus,
} from "./calibrationCoverageGate";
import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import { decideCalibrationWinner } from "./calibrationDeploymentDecision";
import type {
  DecisionConfidenceLevel,
  ReleaseDecisionKind,
} from "./calibrationDeploymentDecision";
import type {
  CalibrationValidationHistory,
  HistoricalComparisonOutcome,
} from "./replayCalibrationDecisions";
import {
  isDeployPredicted,
  isFalseNegative,
  isFalsePositive,
  predictionMatchesHindsight,
} from "./replayCalibrationDecisions";

const STATUSES: CoverageGateStatus[] = ["BLOCK", "WARNING", "OK", "STRONG"];
const IMPACTS: CalibrationCoverageImpact[] = [
  "decision_overridden",
  "confidence_reduced",
  "none",
];

export type CoverageEffectivenessVerdict =
  | "VALIDATED"
  | "PARTIALLY_VALID"
  | "NOT_VALID";

export interface CoverageStatusPerformanceRow {
  status: CoverageGateStatus;
  totalDecisions: number;
  deployCount: number;
  deployPct: number;
  holdRejectCount: number;
  /** predictionMatchesHindsight (gated) */
  winRate: number;
  /** hindsight-optimal PnL ortalaması (yalnızca satırda PnL varsa) */
  avgPnl: number | null;
  /** falsePositive / totalDecisions */
  falsePositiveRate: number;
  /** falseNegative / totalDecisions */
  falseNegativeRate: number;
  /** deploy önerilerinde isabet oranı */
  deployWinRate: number | null;
  /** count < 10 (report warnings) */
  veryLowSample?: boolean;
  /** count < 20 (report warnings) */
  lowSample?: boolean;
  /** Wilson 95% CI for win rate (matches / totalDecisions) */
  winRateCi95: { low: number; high: number };
  /** Wilson 95% CI for deploy win rate when deployCount > 0 */
  deployWinRateCi95: { low: number; high: number } | null;
}

export interface CoverageImpactPerformanceRow {
  impact: CalibrationCoverageImpact;
  totalDecisions: number;
  /** Gated kararın hindsight ile uyumu */
  gatedMatchRate: number;
  /** Base (gatesiz) kararın hindsight ile uyumu */
  baseMatchRate: number;
  /** Ortalama (gatedMatch - baseMatch) — satır bazında farkların ortalaması */
  avgMatchDelta: number;
}

export interface ConfidenceSlicePerformance {
  confidence: DecisionConfidenceLevel;
  n: number;
  matchRate: number;
}

export interface CoverageGateMonotonicityCheck {
  winRateOrdered: boolean;
  avgPnlOrdered: boolean;
  /** STRONG.winRate > WARNING.winRate (ikisi de n>0) */
  strongVsWarningWinRate: boolean | null;
  details: string[];
}

export interface CoverageGateKeyChecks {
  monotonicity: CoverageGateMonotonicityCheck;
  strongBadOutcomeRate: number | null;
  /** BLOCK satırlarında base deploy olsaydı FP oranı (base deploy alt kümesi) */
  blockBaseDeployFalsePositiveRate: number | null;
  blockRowsWhereBaseWouldDeploy: number;
}

export interface CoverageEffectivenessDisclaimers {
  /** Proxy Avg PnL — geçmişe hizalı, canlı beklenen getiri değil */
  proxyPnl: string;
  /** Heuristic verdict — replay doğrulaması, nedensel kanıt değil */
  heuristicVerdict: string;
}

export interface DecisionRelevantSummary {
  byImpactSummary: string;
  confidenceOrderingSummary: string;
  strongestContradiction: string | null;
}

export type ProportionSignificanceHint =
  | "likely real"
  | "uncertain"
  | "very uncertain";

export interface ProportionDifferenceUncertainty {
  label: string;
  /** Absolute difference pA - pB (proportion scale) */
  delta: number;
  significanceHint: ProportionSignificanceHint;
  ciA: { low: number; high: number };
  ciB: { low: number; high: number };
  nA: number;
  nB: number;
}

export interface UncertaintySnapshot {
  /** Comparison with strongest signal where hint is likely real (or fallback text) */
  mostReliableComparison: string;
  /** Comparison that is least trustworthy (very uncertain preferred) */
  mostUncertainComparison: string;
}

export interface CoverageGateEffectivenessResult {
  generatedAt: string;
  totalComparisons: number;
  byStatus: CoverageStatusPerformanceRow[];
  byImpact: CoverageImpactPerformanceRow[];
  byConfidence: ConfidenceSlicePerformance[];
  keyChecks: CoverageGateKeyChecks;
  verdict: CoverageEffectivenessVerdict;
  verdictScore: number;
  executiveSummaryLines: string[];
  findings: string[];
  recommendations: string[];
  disclaimers: CoverageEffectivenessDisclaimers;
  /** Per-status sample warnings (n<20 / n<10) */
  sampleSizeWarnings: string[];
  decisionRelevantSummary: DecisionRelevantSummary;
  /** İki oran farkı + Wilson CI + sezgisel anlamlılık (verdict’e dokunmaz) */
  proportionComparisons: ProportionDifferenceUncertainty[];
  uncertaintySnapshot: UncertaintySnapshot;
  /** Küçük örnek / CI örtüşmesi uyarıları */
  uncertaintyNotes: string[];
}

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

/** Wilson score 95% CI for binomial proportion (k successes, n trials). */
export function wilson95(k: number, n: number): { low: number; high: number } {
  if (n <= 0) return { low: 0, high: 0 };
  const z = 1.96;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const inner = (p * (1 - p) + z2 / (4 * n)) / n;
  const margin = (z * Math.sqrt(Math.max(0, inner))) / denom;
  return {
    low: Math.max(0, center - margin),
    high: Math.min(1, center + margin),
  };
}

export function intervalsOverlap(
  a: { low: number; high: number },
  b: { low: number; high: number },
): boolean {
  return !(a.high < b.low || b.high < a.low);
}

/** Wilson + örneklem / CI örtüşmesi ile pairwise oran farkı ve hint (replay ile aynı mantık). */
export function computeProportionDifferenceUncertainty(
  label: string,
  kA: number,
  nA: number,
  kB: number,
  nB: number,
): ProportionDifferenceUncertainty | null {
  if (nA <= 0 || nB <= 0) return null;
  const pA = kA / nA;
  const pB = kB / nB;
  const delta = pA - pB;
  const ciA = wilson95(kA, nA);
  const ciB = wilson95(kB, nB);
  const minN = Math.min(nA, nB);
  const overlap = intervalsOverlap(ciA, ciB);
  let significanceHint: ProportionSignificanceHint;
  if (minN < 10) {
    significanceHint = "very uncertain";
  } else if (minN < 20 || overlap) {
    significanceHint = "uncertain";
  } else {
    significanceHint = "likely real";
  }
  return {
    label,
    delta,
    significanceHint,
    ciA,
    ciB,
    nA,
    nB,
  };
}

function buildUncertaintySnapshot(
  comps: ProportionDifferenceUncertainty[],
): UncertaintySnapshot {
  const likely = comps.filter((c) => c.significanceHint === "likely real");
  const unreliable = comps.filter((c) => c.significanceHint !== "likely real");

  const reliable =
    likely.length > 0
      ? likely.reduce((a, b) =>
          Math.abs(a.delta) >= Math.abs(b.delta) ? a : b,
        )
      : null;

  const strongestUntrustworthy =
    unreliable.length > 0
      ? unreliable.reduce((a, b) =>
          Math.abs(a.delta) >= Math.abs(b.delta) ? a : b,
        )
      : null;

  return {
    mostReliableComparison: reliable
      ? `${reliable.label}: |Δ|=${(Math.abs(reliable.delta) * 100).toFixed(1)}pp, hint=${reliable.significanceHint} (n=${reliable.nA}/${reliable.nB})`
      : "(none — no comparison reached \"likely real\" under Wilson + sample heuristics)",
    mostUncertainComparison: strongestUntrustworthy
      ? `${strongestUntrustworthy.label}: |Δ|=${(Math.abs(strongestUntrustworthy.delta) * 100).toFixed(1)}pp, hint=${strongestUntrustworthy.significanceHint} (n=${strongestUntrustworthy.nA}/${strongestUntrustworthy.nB}) — too uncertain to treat as a reliable ranking signal`
      : "(none — all pairwise comparisons cleared \"likely real\" heuristics, or insufficient data)",
  };
}

function buildUncertaintyNotes(
  byStatus: CoverageStatusPerformanceRow[],
  proportionComparisons: ProportionDifferenceUncertainty[],
): string[] {
  const notes: string[] = [];
  const anySmall = byStatus.some(
    (r) => r.totalDecisions > 0 && r.lowSample,
  );
  if (anySmall) {
    notes.push(
      "Per-status sample sizes are often small: treat pairwise win-rate differences as potentially noise-dominated.",
    );
  }
  const sw = proportionComparisons.find((c) =>
    c.label.includes("STRONG vs WARNING"),
  );
  if (sw && intervalsOverlap(sw.ciA, sw.ciB)) {
    notes.push(
      "STRONG vs WARNING win-rate 95% CIs overlap strongly; apparent ordering is not reliable from this replay alone.",
    );
  }
  const okw = proportionComparisons.find((c) =>
    c.label.includes("OK vs WARNING"),
  );
  if (okw && intervalsOverlap(okw.ciA, okw.ciB)) {
    notes.push(
      "OK vs WARNING win-rate 95% CIs overlap; do not rank these segments confidently.",
    );
  }
  const hl = proportionComparisons.find((c) =>
    c.label.includes("high vs low"),
  );
  if (hl && intervalsOverlap(hl.ciA, hl.ciB)) {
    notes.push(
      "high vs low gated match-rate 95% CIs overlap strongly; confidence-based ordering is not reliable from this sample.",
    );
  }
  return notes;
}

function optimalHindsightPnl(h: HistoricalComparisonOutcome): number | undefined {
  const r = h.realized;
  if (!r) return undefined;
  if (h.hindsightOptimal === "deploy_a" && r.pnlA !== undefined) return r.pnlA;
  if (h.hindsightOptimal === "deploy_b" && r.pnlB !== undefined) return r.pnlB;
  return undefined;
}

function emptySegment(
  status: CoverageGateStatus,
): CoverageStatusPerformanceRow {
  return {
    status,
    totalDecisions: 0,
    deployCount: 0,
    deployPct: 0,
    holdRejectCount: 0,
    winRate: 0,
    avgPnl: null,
    falsePositiveRate: 0,
    falseNegativeRate: 0,
    deployWinRate: null,
    winRateCi95: { low: 0, high: 0 },
    deployWinRateCi95: null,
  };
}

function checkMonotonicity(
  rows: CoverageStatusPerformanceRow[],
): CoverageGateMonotonicityCheck {
  const byStatus = new Map(rows.map((r) => [r.status, r]));
  const order: CoverageGateStatus[] = ["BLOCK", "WARNING", "OK", "STRONG"];
  const details: string[] = [];

  const wrs = order.map((s) => {
    const row = byStatus.get(s);
    return row && row.totalDecisions > 0 ? row.winRate : null;
  });
  let winRateOrdered = true;
  for (let i = 1; i < wrs.length; i++) {
    const prev = wrs[i - 1];
    const cur = wrs[i];
    if (prev == null || cur == null) continue;
    if (cur < prev - 1e-9) {
      winRateOrdered = false;
      details.push(
        `Win rate not monotonic: ${order[i - 1]} (${(prev * 100).toFixed(1)}%) > ${order[i]} (${(cur * 100).toFixed(1)}%).`,
      );
    }
  }

  const pnls = order.map((s) => {
    const row = byStatus.get(s);
    return row && row.totalDecisions > 0 && row.avgPnl != null
      ? row.avgPnl
      : null;
  });
  let avgPnlOrdered = true;
  for (let i = 1; i < pnls.length; i++) {
    const prev = pnls[i - 1];
    const cur = pnls[i];
    if (prev == null || cur == null) continue;
    if (cur < prev - 1e-9) {
      avgPnlOrdered = false;
      details.push(
        `Avg PnL not monotonic: ${order[i - 1]} (${prev.toFixed(3)}) > ${order[i]} (${cur.toFixed(3)}).`,
      );
    }
  }

  const sRow = byStatus.get("STRONG");
  const wRow = byStatus.get("WARNING");
  let strongVsWarningWinRate: boolean | null = null;
  if (
    sRow &&
    wRow &&
    sRow.totalDecisions > 0 &&
    wRow.totalDecisions > 0
  ) {
    strongVsWarningWinRate = sRow.winRate > wRow.winRate + 1e-9;
    if (!strongVsWarningWinRate) {
      details.push(
        `STRONG win rate (${(sRow.winRate * 100).toFixed(1)}%) not above WARNING (${(wRow.winRate * 100).toFixed(1)}%).`,
      );
    }
  }

  return {
    winRateOrdered,
    avgPnlOrdered,
    strongVsWarningWinRate,
    details,
  };
}

const DISCLAIMERS: CoverageEffectivenessDisclaimers = {
  proxyPnl:
    "Proxy Avg PnL uses hindsight-optimal batch PnL where labels exist; it is not realized live expectancy, forward edge, or OOS performance.",
  heuristicVerdict:
    "Heuristic verdict scores replay-model fit on archived comparisons only; it is not proof of real-world causal impact of the coverage gate.",
};

function pickStrongestContradiction(
  mono: CoverageGateMonotonicityCheck,
  findings: string[],
): string | null {
  if (mono.strongVsWarningWinRate === false) {
    const d = mono.details.find((x) => x.includes("STRONG win rate"));
    if (d) return d;
  }
  const wr = mono.details.find((x) => x.includes("Win rate not monotonic"));
  if (wr) return wr;
  const pnl = mono.details.find((x) => x.includes("Avg PnL not monotonic"));
  if (pnl) return pnl;
  const inc = findings.find((x) => x.includes("Inconsistency"));
  if (inc) return inc;
  return mono.details[0] ?? null;
}

function buildDecisionRelevantSummary(
  byImpact: CoverageImpactPerformanceRow[],
  byConfidence: ConfidenceSlicePerformance[],
  mono: CoverageGateMonotonicityCheck,
  findings: string[],
): DecisionRelevantSummary {
  const fmtImpact = (label: string, row: CoverageImpactPerformanceRow | undefined) =>
    row && row.totalDecisions > 0
      ? `${label}: n=${row.totalDecisions} gated=${(row.gatedMatchRate * 100).toFixed(1)}% base=${(row.baseMatchRate * 100).toFixed(1)}% avgΔ=${row.avgMatchDelta.toFixed(4)}`
      : `${label}: n=0`;
  const ov = byImpact.find((r) => r.impact === "decision_overridden");
  const red = byImpact.find((r) => r.impact === "confidence_reduced");
  const non = byImpact.find((r) => r.impact === "none");
  const byImpactSummary = [
    fmtImpact("overridden", ov),
    fmtImpact("reduced", red),
    fmtImpact("none", non),
  ].join(" · ");

  const order: DecisionConfidenceLevel[] = ["high", "medium", "low", "none"];
  const parts: string[] = [];
  for (const c of order) {
    const s = byConfidence.find((x) => x.confidence === c);
    if (s && s.n > 0) {
      parts.push(
        `${c} ${(s.matchRate * 100).toFixed(1)}% (n=${s.n})`,
      );
    }
  }
  const confidenceOrderingSummary =
    parts.length > 0
      ? `Match rate by gated confidence: ${parts.join(" → ")}`
      : "No gated confidence slices with n>0.";

  return {
    byImpactSummary,
    confidenceOrderingSummary,
    strongestContradiction: pickStrongestContradiction(mono, findings),
  };
}

function buildSampleSizeWarnings(
  byStatus: CoverageStatusPerformanceRow[],
): string[] {
  const out: string[] = [];
  for (const r of byStatus) {
    if (r.totalDecisions === 0) continue;
    if (r.veryLowSample) {
      out.push(
        `${r.status}: very low sample (n=${r.totalDecisions} < 10) — segment metrics unreliable.`,
      );
    } else if (r.lowSample) {
      out.push(
        `${r.status}: low sample (n=${r.totalDecisions} < 20) — interpret with caution.`,
      );
    }
  }
  return out;
}

function computeVerdict(
  mono: CoverageGateMonotonicityCheck,
  strongBad: number | null,
  strongN: number,
): { verdict: CoverageEffectivenessVerdict; score: number } {
  let score = 0;
  if (mono.winRateOrdered) score += 2;
  if (mono.avgPnlOrdered) score += 1;
  if (mono.strongVsWarningWinRate === true) score += 2;
  if (mono.strongVsWarningWinRate === null) score += 0;
  if (strongN > 0 && strongBad != null && strongBad < 0.35) score += 1;
  if (strongN > 0 && strongBad != null && strongBad > 0.5) score -= 2;

  if (score >= 5) return { verdict: "VALIDATED", score };
  if (score >= 2) return { verdict: "PARTIALLY_VALID", score };
  return { verdict: "NOT_VALID", score };
}

/**
 * Prefix-geçmiş ile satır başına kapsam kapısı (yalnızca geçmiş veri); gated karar vs hindsight.
 */
export function analyzeCoverageGateEffectiveness(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CoverageGateEffectivenessResult {
  const comparisons = history.comparisons;
  const n = comparisons.length;

  const segAccum: Record<
    CoverageGateStatus,
    {
      n: number;
      match: number;
      deploy: number;
      deployMatch: number;
      fp: number;
      fn: number;
      pnlSum: number;
      pnlCount: number;
    }
  > = {
    BLOCK: { n: 0, match: 0, deploy: 0, deployMatch: 0, fp: 0, fn: 0, pnlSum: 0, pnlCount: 0 },
    WARNING: { n: 0, match: 0, deploy: 0, deployMatch: 0, fp: 0, fn: 0, pnlSum: 0, pnlCount: 0 },
    OK: { n: 0, match: 0, deploy: 0, deployMatch: 0, fp: 0, fn: 0, pnlSum: 0, pnlCount: 0 },
    STRONG: { n: 0, match: 0, deploy: 0, deployMatch: 0, fp: 0, fn: 0, pnlSum: 0, pnlCount: 0 },
  };

  const impactAccum: Record<
    CalibrationCoverageImpact,
    { n: number; gatedMatch: number; baseMatch: number; deltaSum: number }
  > = {
    decision_overridden: { n: 0, gatedMatch: 0, baseMatch: 0, deltaSum: 0 },
    confidence_reduced: { n: 0, gatedMatch: 0, baseMatch: 0, deltaSum: 0 },
    none: { n: 0, gatedMatch: 0, baseMatch: 0, deltaSum: 0 },
  };

  const confAccum: Record<
    DecisionConfidenceLevel,
    { n: number; match: number }
  > = {
    high: { n: 0, match: 0 },
    medium: { n: 0, match: 0 },
    low: { n: 0, match: 0 },
    none: { n: 0, match: 0 },
  };

  let strongMismatch = 0;
  let strongTotal = 0;

  let blockBaseDeploy = 0;
  let blockBaseDeployFp = 0;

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
    const impact = computeCalibrationCoverageImpact(base, gated);

    const status = gate.status;
    const match = predictionMatchesHindsight(gated.decision, h.hindsightOptimal);
    const baseMatch = predictionMatchesHindsight(base.decision, h.hindsightOptimal);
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

    const pnl = optimalHindsightPnl(h);
    if (pnl !== undefined) {
      acc.pnlSum += pnl;
      acc.pnlCount++;
    }

    const ia = impactAccum[impact];
    ia.n++;
    if (match) ia.gatedMatch++;
    if (baseMatch) ia.baseMatch++;
    ia.deltaSum += (match ? 1 : 0) - (baseMatch ? 1 : 0);

    const conf = gated.confidence;
    confAccum[conf].n++;
    if (match) confAccum[conf].match++;

    if (status === "STRONG") {
      strongTotal++;
      if (!match) strongMismatch++;
    }

    if (status === "BLOCK" && isDeployPredicted(base.decision)) {
      blockBaseDeploy++;
      if (isFalsePositive(base.decision, h.hindsightOptimal)) {
        blockBaseDeployFp++;
      }
    }
  }

  const byStatus: CoverageStatusPerformanceRow[] = STATUSES.map((status) => {
    const a = segAccum[status];
    if (a.n === 0) return emptySegment(status);
    const holdReject = a.n - a.deploy;
    return {
      status,
      totalDecisions: a.n,
      deployCount: a.deploy,
      deployPct: safeRate(a.deploy, a.n),
      holdRejectCount: holdReject,
      winRate: safeRate(a.match, a.n),
      avgPnl: a.pnlCount > 0 ? a.pnlSum / a.pnlCount : null,
      falsePositiveRate: safeRate(a.fp, a.n),
      falseNegativeRate: safeRate(a.fn, a.n),
      deployWinRate: a.deploy > 0 ? safeRate(a.deployMatch, a.deploy) : null,
      veryLowSample: a.n < 10,
      lowSample: a.n < 20,
      winRateCi95: wilson95(a.match, a.n),
      deployWinRateCi95:
        a.deploy > 0 ? wilson95(a.deployMatch, a.deploy) : null,
    };
  });

  const byImpact: CoverageImpactPerformanceRow[] = IMPACTS.map((impact) => {
    const a = impactAccum[impact];
    if (a.n === 0) {
      return {
        impact,
        totalDecisions: 0,
        gatedMatchRate: 0,
        baseMatchRate: 0,
        avgMatchDelta: 0,
      };
    }
    return {
      impact,
      totalDecisions: a.n,
      gatedMatchRate: safeRate(a.gatedMatch, a.n),
      baseMatchRate: safeRate(a.baseMatch, a.n),
      avgMatchDelta: a.deltaSum / a.n,
    };
  });

  const byConfidence: ConfidenceSlicePerformance[] = (
    ["high", "medium", "low", "none"] as DecisionConfidenceLevel[]
  ).map((confidence) => {
    const c = confAccum[confidence];
    return {
      confidence,
      n: c.n,
      matchRate: safeRate(c.match, c.n),
    };
  });

  const mono = checkMonotonicity(byStatus);
  const strongBadRate =
    strongTotal > 0 ? strongMismatch / strongTotal : null;

  const keyChecks: CoverageGateKeyChecks = {
    monotonicity: mono,
    strongBadOutcomeRate: strongBadRate,
    blockBaseDeployFalsePositiveRate:
      blockBaseDeploy > 0 ? blockBaseDeployFp / blockBaseDeploy : null,
    blockRowsWhereBaseWouldDeploy: blockBaseDeploy,
  };

  const { verdict, score } = computeVerdict(mono, strongBadRate, strongTotal);

  const sRow = byStatus.find((r) => r.status === "STRONG");
  const wRow = byStatus.find((r) => r.status === "WARNING");
  const bRow = byStatus.find((r) => r.status === "BLOCK");

  const executiveSummaryLines: string[] = [];
  if (sRow && wRow && sRow.totalDecisions > 0 && wRow.totalDecisions > 0) {
    const diff = (sRow.winRate - wRow.winRate) * 100;
    executiveSummaryLines.push(
      `STRONG vs WARNING gated win rate delta: ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} percentage points (STRONG ${(sRow.winRate * 100).toFixed(1)}% vs WARNING ${(wRow.winRate * 100).toFixed(1)}%).`,
    );
  }
  if (bRow && bRow.totalDecisions > 0) {
    executiveSummaryLines.push(
      `BLOCK segment win rate (gated): ${(bRow.winRate * 100).toFixed(1)}%; proxy avg PnL (where available): ${bRow.avgPnl != null ? bRow.avgPnl.toFixed(3) : "n/a"}.`,
    );
  }
  if (keyChecks.blockBaseDeployFalsePositiveRate != null) {
    executiveSummaryLines.push(
      `Among BLOCK rows where base would deploy, ${(keyChecks.blockBaseDeployFalsePositiveRate * 100).toFixed(1)}% would have been false-positive deploys vs hindsight.`,
    );
  }
  executiveSummaryLines.push(`Verdict: ${verdict} (score ${score}).`);

  const findings: string[] = [
    "Method: each row's gate uses coverage from comparisons[0..i-1] only (prefix), then gated vs hindsight — avoids labeling with future data.",
    ...mono.details,
  ];
  if (strongBadRate != null) {
    findings.push(
      `STRONG segment bad outcomes (mismatch): ${(strongBadRate * 100).toFixed(1)}% of STRONG rows.`,
    );
  }
  const noneSlice = byConfidence.find((c) => c.confidence === "none");
  const highSlice = byConfidence.find((c) => c.confidence === "high");
  if (noneSlice && noneSlice.n > 0 && highSlice && highSlice.n > 0) {
    if (noneSlice.matchRate > highSlice.matchRate + 0.05) {
      findings.push(
        "Inconsistency: `none` confidence shows higher match rate than `high` — gate labels may not align with outcomes.",
      );
    }
  }

  const recommendations: string[] = [];
  if (verdict === "NOT_VALID") {
    recommendations.push(
      "Revisit coverage gate thresholds or inputs; current labels do not track hindsight quality.",
    );
  } else if (verdict === "PARTIALLY_VALID") {
    recommendations.push(
      "Consider tightening STRONG criteria or adding orthogonal quality signals.",
    );
  } else {
    recommendations.push(
      "Keep gate logic; monitor STRONG bad-outcome rate over time.",
    );
  }

  const decisionRelevantSummary = buildDecisionRelevantSummary(
    byImpact,
    byConfidence,
    mono,
    findings,
  );
  const sampleSizeWarnings = buildSampleSizeWarnings(byStatus);

  const proportionComparisons: ProportionDifferenceUncertainty[] = [];
  const sAcc = segAccum.STRONG;
  const wAcc = segAccum.WARNING;
  const oAcc = segAccum.OK;
  const pcSW = computeProportionDifferenceUncertainty(
    "STRONG vs WARNING (win rate)",
    sAcc.match,
    sAcc.n,
    wAcc.match,
    wAcc.n,
  );
  if (pcSW) proportionComparisons.push(pcSW);
  const pcOW = computeProportionDifferenceUncertainty(
    "OK vs WARNING (win rate)",
    oAcc.match,
    oAcc.n,
    wAcc.match,
    wAcc.n,
  );
  if (pcOW) proportionComparisons.push(pcOW);
  const hAcc = confAccum.high;
  const lAcc = confAccum.low;
  const pcHL = computeProportionDifferenceUncertainty(
    "high vs low (gated match rate)",
    hAcc.match,
    hAcc.n,
    lAcc.match,
    lAcc.n,
  );
  if (pcHL) proportionComparisons.push(pcHL);

  const uncertaintySnapshot = buildUncertaintySnapshot(proportionComparisons);
  const uncertaintyNotes = buildUncertaintyNotes(
    byStatus,
    proportionComparisons,
  );

  return {
    generatedAt: new Date().toISOString(),
    totalComparisons: n,
    byStatus,
    byImpact,
    byConfidence,
    keyChecks,
    verdict,
    verdictScore: score,
    executiveSummaryLines,
    findings,
    recommendations,
    disclaimers: DISCLAIMERS,
    sampleSizeWarnings,
    decisionRelevantSummary,
    proportionComparisons,
    uncertaintySnapshot,
    uncertaintyNotes,
  };
}
