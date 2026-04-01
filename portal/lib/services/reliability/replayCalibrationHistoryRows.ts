/**
 * Prefix replay: her satır için gate status ve gated confidence (uncertainty validation ile aynı mantık).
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
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";
import { predictionMatchesHindsight } from "./replayCalibrationDecisions";

export interface ReplayCalibrationHistoryRowsResult {
  rowStatus: CoverageGateStatus[];
  rowMatch: boolean[];
  rowConf: DecisionConfidenceLevel[];
}

/**
 * history.comparisons sırasıyla replay; satır başına gate status ve confidence.
 */
export function replayCalibrationHistoryRows(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): ReplayCalibrationHistoryRowsResult {
  const comparisons = history.comparisons;
  const n = comparisons.length;
  const rowStatus: CoverageGateStatus[] = [];
  const rowMatch: boolean[] = [];
  const rowConf: DecisionConfidenceLevel[] = [];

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
    const conf = gated.confidence;

    rowStatus.push(status);
    rowMatch.push(match);
    rowConf.push(conf);
  }

  return { rowStatus, rowMatch, rowConf };
}
