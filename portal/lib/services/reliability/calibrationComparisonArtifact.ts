import type { CalibrationComparisonPayload } from "./compareCalibrationBatches";
import type {
  CalibrationCoverageGateEvaluation,
  CalibrationCoverageImpact,
} from "./calibrationCoverageGate";
import type { CalibrationReleaseDecisionResult } from "./calibrationDeploymentDecision";
import type { CalibrationThresholdProfileName } from "./calibrationDecisionThresholds";
import type { CalibrationReleaseGateResult } from "./calibrationReleaseGate";

export interface CalibrationArtifactCompactSummary {
  decision: string;
  gateStatus: string;
  allowed: boolean;
  recommendedBatchId: string | null;
  confidence: string;
  blockerCount: number;
  warningCount: number;
}

export interface CalibrationComparisonArtifact {
  generatedAt: string;
  profileName: CalibrationThresholdProfileName | "custom";
  batchA: string;
  batchB: string;
  comparison: CalibrationComparisonPayload;
  /** Geçmiş `--history` ile kapsam kapısı çalıştırıldıysa dolu. */
  coverageGate?: CalibrationCoverageGateEvaluation;
  /** Kapsam kapısının karara etkisi (`--history` ile). */
  coverageImpact?: CalibrationCoverageImpact;
  decision: CalibrationReleaseDecisionResult;
  releaseGate: CalibrationReleaseGateResult;
  compactSummary: CalibrationArtifactCompactSummary;
}

export interface BuildCalibrationComparisonArtifactParams {
  profileName: CalibrationThresholdProfileName | "custom";
  batchA: string;
  batchB: string;
  comparison: CalibrationComparisonPayload;
  coverageGate?: CalibrationCoverageGateEvaluation;
  coverageImpact?: CalibrationCoverageImpact;
  decision: CalibrationReleaseDecisionResult;
  releaseGate: CalibrationReleaseGateResult;
}

/**
 * Karşılaştırma + deploy kararı + release gate tek JSON artefaktında birleşir.
 */
export function buildCalibrationComparisonArtifact(
  params: BuildCalibrationComparisonArtifactParams,
): CalibrationComparisonArtifact {
  const {
    profileName,
    batchA,
    batchB,
    comparison,
    coverageGate,
    coverageImpact,
    decision,
    releaseGate,
  } = params;

  const compactSummary: CalibrationArtifactCompactSummary = {
    decision: decision.decision,
    gateStatus: releaseGate.gateStatus,
    allowed: releaseGate.allowed,
    recommendedBatchId: releaseGate.recommendedBatchId,
    confidence: decision.confidence,
    blockerCount: releaseGate.blockingReasons.length,
    warningCount: releaseGate.warnings.length,
  };

  return {
    generatedAt: new Date().toISOString(),
    profileName,
    batchA,
    batchB,
    comparison,
    coverageGate,
    coverageImpact,
    decision,
    releaseGate,
    compactSummary,
  };
}

/**
 * Dosya adı için güvenli kısa kimlik (deterministik).
 */
export function shortBatchIdForFilename(id: string): string {
  const s = id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 12);
  return s || "batch";
}

export function calibrationArtifactFilenameBase(
  batchA: string,
  batchB: string,
  profileName?: CalibrationThresholdProfileName | "custom",
): string {
  const base = `calibration-compare-${shortBatchIdForFilename(batchA)}-vs-${shortBatchIdForFilename(batchB)}`;
  if (profileName && profileName !== "default") {
    return `${base}-${profileName}`;
  }
  return base;
}
