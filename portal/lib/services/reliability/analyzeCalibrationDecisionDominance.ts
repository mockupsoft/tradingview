import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";
import type { CalibrationDecisionTraceResult } from "./traceCalibrationDecisionFlow";
import { traceCalibrationDecisionFlow } from "./traceCalibrationDecisionFlow";

export type DecisionDominanceClassification =
  | "thresholds_rarely_used"
  | "single_rule_dominance"
  | "distributed_decision";

export interface DominanceByStep {
  check_telemetry: number;
  check_verdicts: number;
  check_better_batch: number;
  check_ge50_block: number;
  check_global_uto_r_block: number;
  check_symbol_notes: number;
  check_winner_verdict: number;
  check_blocking_risks: number;
  check_confidence_policy: number;
  finalize: number;
}

export interface CalibrationDecisionDominanceRow {
  batchA: string;
  batchB: string;
  id?: string;
  firstFailingStep: string | null;
  dominantStep: keyof DominanceByStep;
  earlyExit: boolean;
  thresholdsEvaluated: boolean;
  finalDecision: CalibrationDecisionTraceResult["finalDecision"];
}

export interface CalibrationDecisionDominanceResult {
  generatedAt: string;
  totalComparisons: number;
  earlyExitCount: number;
  thresholdEvaluatedCount: number;
  /** thresholdEvaluatedCount / totalComparisons */
  thresholdUsageRate: number;
  dominanceByStep: DominanceByStep;
  mostDominantStep: string;
  classification: DecisionDominanceClassification;
  rows: CalibrationDecisionDominanceRow[];
}

/** Gate adımı nihai “blok” sayımına dahil edilmez; finalize karar özetidir. */
const SKIP_FOR_FIRST_FAIL = new Set(["check_release_gate"]);

function emptyDominance(): DominanceByStep {
  return {
    check_telemetry: 0,
    check_verdicts: 0,
    check_better_batch: 0,
    check_ge50_block: 0,
    check_global_uto_r_block: 0,
    check_symbol_notes: 0,
    check_winner_verdict: 0,
    check_blocking_risks: 0,
    check_confidence_policy: 0,
    finalize: 0,
  };
}

function mapTraceStepToDominanceKey(
  step: string,
): keyof DominanceByStep | null {
  switch (step) {
    case "check_telemetry":
      return "check_telemetry";
    case "check_verdicts":
      return "check_verdicts";
    case "check_better_batch":
      return "check_better_batch";
    case "check_ge50_block":
      return "check_ge50_block";
    case "check_global_uto_r_block":
      return "check_global_uto_r_block";
    case "check_symbol_winner_notes":
    case "check_symbol_concentration":
      return "check_symbol_notes";
    case "check_winner_verdict":
      return "check_winner_verdict";
    case "check_blocking_risks":
      return "check_blocking_risks";
    case "check_confidence_policy":
      return "check_confidence_policy";
    case "finalize":
    case "finalize_decision":
      return "finalize";
    default:
      return null;
  }
}

/**
 * İlk fail eden adımı veya deploy yolunda finalize'i döndürür.
 */
export function getDominantStepKey(
  tr: CalibrationDecisionTraceResult,
): keyof DominanceByStep {
  for (const t of tr.trace) {
    if (SKIP_FOR_FIRST_FAIL.has(t.step)) continue;
    if (t.outcome === "fail") {
      const k = mapTraceStepToDominanceKey(t.step);
      if (k) return k;
    }
  }
  return "finalize";
}

function traceHasThresholdSteps(tr: CalibrationDecisionTraceResult): boolean {
  return tr.trace.some((s) => s.step === "check_ge50_block");
}

function isEarlyExitDominant(d: keyof DominanceByStep): boolean {
  return (
    d === "check_telemetry" ||
    d === "check_verdicts" ||
    d === "check_better_batch"
  );
}

function classifyDominance(
  total: number,
  thresholdUsageRate: number,
  dominanceByStep: DominanceByStep,
): DecisionDominanceClassification {
  if (thresholdUsageRate < 0.2) {
    return "thresholds_rarely_used";
  }
  if (total > 0) {
    let max = 0;
    for (const v of Object.values(dominanceByStep)) {
      if (v > max) max = v;
    }
    if (max / total > 0.5) {
      return "single_rule_dominance";
    }
  }
  return "distributed_decision";
}

/**
 * Geçmiş karşılaştırmalar için hangi karar adımının sonucu domine ettiğini sayar (tuning değil).
 */
export function analyzeCalibrationDecisionDominance(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationDecisionDominanceResult {
  const dominanceByStep = emptyDominance();
  const rows: CalibrationDecisionDominanceRow[] = [];

  let earlyExitCount = 0;
  let thresholdEvaluatedCount = 0;

  for (const h of history.comparisons) {
    const payload = compareCalibrationBatches(h.batchA, h.batchB, thresholds);
    const tr = traceCalibrationDecisionFlow(payload, thresholds);

    const firstFail = tr.trace.find(
      (t) =>
        !SKIP_FOR_FIRST_FAIL.has(t.step) && t.outcome === "fail",
    );
    const firstFailingStep = firstFail?.step ?? null;

    const dominantStep = getDominantStepKey(tr);
    dominanceByStep[dominantStep]++;

    const thresholdsEvaluated = traceHasThresholdSteps(tr);
    if (thresholdsEvaluated) thresholdEvaluatedCount++;

    const earlyExit = isEarlyExitDominant(dominantStep);
    if (earlyExit) earlyExitCount++;

    rows.push({
      id: h.id,
      batchA: h.batchA,
      batchB: h.batchB,
      firstFailingStep,
      dominantStep,
      earlyExit,
      thresholdsEvaluated,
      finalDecision: tr.finalDecision,
    });
  }

  const totalComparisons = history.comparisons.length;
  const thresholdUsageRate =
    totalComparisons > 0 ? thresholdEvaluatedCount / totalComparisons : 0;

  let mostDominantStep = "check_telemetry";
  let maxC = -1;
  for (const [k, v] of Object.entries(dominanceByStep) as [
    keyof DominanceByStep,
    number,
  ][]) {
    if (v > maxC) {
      maxC = v;
      mostDominantStep = k;
    }
  }
  if (maxC <= 0) mostDominantStep = "none";

  const classification = classifyDominance(
    totalComparisons,
    thresholdUsageRate,
    dominanceByStep,
  );

  return {
    generatedAt: new Date().toISOString(),
    totalComparisons,
    earlyExitCount,
    thresholdEvaluatedCount,
    thresholdUsageRate,
    dominanceByStep,
    mostDominantStep,
    classification,
    rows,
  };
}
