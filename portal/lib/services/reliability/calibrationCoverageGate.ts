import { analyzeCalibrationDatasetCoverage } from "./analyzeCalibrationDatasetCoverage";
import type { CalibrationDatasetCoverageResult } from "./analyzeCalibrationDatasetCoverage";
import type { CalibrationComparisonPayload } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import type { CalibrationReleaseDecisionResult } from "./calibrationDeploymentDecision";
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";

export type CoverageGateStatus = "BLOCK" | "WARNING" | "OK" | "STRONG";

export type CalibrationCoverageImpact =
  | "decision_overridden"
  | "confidence_reduced"
  | "none";

/** CLI / artefakt için İngilizce sabit mesajlar (spesifikasyon). */
export const COVERAGE_GATE_MESSAGES: Record<CoverageGateStatus, string> = {
  BLOCK:
    "Dataset is insufficient. Calibration decisions are not reliable.",
  WARNING:
    "Dataset is weak. Results should be interpreted cautiously.",
  OK: "Dataset is usable for calibration.",
  STRONG:
    "Dataset is strong and reliable for calibration decisions.",
};

const REASON_BY_LEVEL: [string, string, string, string] = [
  "insufficient dataset",
  "weak calibration coverage",
  "usable dataset",
  "high-quality dataset",
];

function levelToStatus(level: number): CoverageGateStatus {
  const statusMap: CoverageGateStatus[] = [
    "BLOCK",
    "WARNING",
    "OK",
    "STRONG",
  ];
  const idx = Math.max(0, Math.min(3, level));
  return statusMap[idx]!;
}

const COVERAGE_GATE_REASON_PREFIX = "Coverage gate:";

/**
 * fullDecisionPathRate (r) bandları — `scripts/recalibrate-coverage-thresholds.ts`
 * ile replay önekleri üzerinde yüzdelik ve aday setlere göre kalibre edildi.
 * r < blockMax → BLOCK; r < warningMax → WARNING; r < okMax → OK; aksi STRONG.
 */
export const COVERAGE_GATE_FULL_PATH_RATE_THRESHOLDS = {
  blockMax: 0.08,
  warningMax: 0.35,
  okMax: 0.72,
} as const;

/**
 * Yalnızca fullDecisionPathRate bantları (erken çıkış / stabilite düşürücüleri yok).
 * Tanı ve modifier ayrıştırması için.
 */
export function coverageGateScalarBaseStatus(
  coverageResult: CalibrationDatasetCoverageResult,
): CoverageGateStatus {
  const r = coverageResult.rates.fullDecisionPathRate;
  const { blockMax, warningMax, okMax } =
    COVERAGE_GATE_FULL_PATH_RATE_THRESHOLDS;
  if (r < blockMax) return "BLOCK";
  if (r < warningMax) return "WARNING";
  if (r < okMax) return "OK";
  return "STRONG";
}

/**
 * İki release kararı arasında kapsam kapısının etkisini sınıflandırır.
 */
export function computeCalibrationCoverageImpact(
  base: CalibrationReleaseDecisionResult,
  gated: CalibrationReleaseDecisionResult,
): CalibrationCoverageImpact {
  if (base.decision !== gated.decision) return "decision_overridden";
  if (base.confidence !== gated.confidence) return "confidence_reduced";
  const gatedHasCoverage = gated.reasons.some((r) =>
    r.startsWith(COVERAGE_GATE_REASON_PREFIX),
  );
  const baseHasCoverage = base.reasons.some((r) =>
    r.startsWith(COVERAGE_GATE_REASON_PREFIX),
  );
  if (gatedHasCoverage && !baseHasCoverage) return "confidence_reduced";
  return "none";
}

/**
 * Geçmiş kapsam özetinden deterministik gate durumu (saf fonksiyon).
 */
export function evaluateCalibrationCoverageGate(
  coverageResult: CalibrationDatasetCoverageResult,
): CalibrationCoverageGateEvaluation {
  const { coverage, rates, totalComparisons } = coverageResult;
  const earlyNumerator =
    coverage.noTelemetryCount +
    coverage.doubleRejectCount +
    coverage.noBetterBatchCount;
  const earlyExitRate =
    totalComparisons > 0 ? earlyNumerator / totalComparisons : 0;

  const noTelemetryRate = safeDiv(
    coverage.noTelemetryCount,
    totalComparisons,
  );
  const doubleRejectRate = safeDiv(
    coverage.doubleRejectCount,
    totalComparisons,
  );
  const noBetterBatchRate = safeDiv(
    coverage.noBetterBatchCount,
    totalComparisons,
  );

  const r = rates.fullDecisionPathRate;
  const { blockMax, warningMax, okMax } =
    COVERAGE_GATE_FULL_PATH_RATE_THRESHOLDS;
  let level: number;
  if (r < blockMax) level = 0;
  else if (r < warningMax) level = 1;
  else if (r < okMax) level = 2;
  else level = 3;

  if (totalComparisons > 0 && earlyExitRate > 0.75) {
    level = 0;
  } else if (totalComparisons > 0 && earlyExitRate > 0.6) {
    level = Math.min(level, 1);
  } else if (totalComparisons > 0 && earlyExitRate > 0.5) {
    level = Math.max(0, level - 1);
  }

  const outcomeStability = coverageResult.outcomeStability;
  const fullPathN = coverage.fullDecisionPathCount;
  if (
    fullPathN > 0 &&
    outcomeStability !== undefined &&
    outcomeStability < 0.6
  ) {
    level = Math.max(0, level - 1);
  }

  const deployDirectionStability = coverageResult.deployDirectionStability;
  if (
    coverage.deployCandidateCount > 0 &&
    deployDirectionStability !== undefined &&
    deployDirectionStability < 0.6
  ) {
    level = Math.max(0, level - 1);
  }

  const status = levelToStatus(level);
  const reason = REASON_BY_LEVEL[Math.max(0, Math.min(3, level))];

  const dominantDecisionCount = coverageResult.dominantDecisionCount;

  return {
    status,
    reason,
    fullDecisionPathRate: rates.fullDecisionPathRate,
    thresholdPathRate: rates.thresholdPathRate,
    deployCandidateRate: rates.deployCandidateRate,
    earlyExitRate,
    earlyExitBreakdown: {
      noTelemetryRate,
      doubleRejectRate,
      noBetterBatchRate,
    },
    outcomeStability,
    deployDirectionStability,
    dominantDecisionCount,
    isReliable: status !== "BLOCK",
    message: COVERAGE_GATE_MESSAGES[status],
  };
}

function safeDiv(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

export interface CalibrationCoverageGateEvaluation {
  status: CoverageGateStatus;
  /** Kısa makine sebebi (ör. insufficient dataset) */
  reason: string;
  fullDecisionPathRate: number;
  thresholdPathRate: number;
  deployCandidateRate: number;
  earlyExitRate: number;
  earlyExitBreakdown: {
    noTelemetryRate: number;
    doubleRejectRate: number;
    noBetterBatchRate: number;
  };
  /** Tam yol örneklerinde tüm finalDecision tutarlılığı (dominant / n). */
  outcomeStability?: number;
  /**
   * Tam yol içindeki DEPLOY_A | DEPLOY_B örneklerinde yön tutarlılığı; deploy adayı yoksa veya tam yolda deploy yoksa yok.
   */
  deployDirectionStability?: number;
  dominantDecisionCount?: number;
  isReliable: boolean;
  message: string;
}

export interface CalibrationComparisonPayloadWithCoverage
  extends CalibrationComparisonPayload {
  coverage: CalibrationCoverageGateEvaluation;
}

/**
 * Geçmiş üzerinden kapsam analizi + gate; karşılaştırma metriklerine dokunmaz.
 */
export function attachDatasetCoverageToComparison(
  payload: CalibrationComparisonPayload,
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds,
): CalibrationComparisonPayloadWithCoverage {
  const cov = analyzeCalibrationDatasetCoverage(history, thresholds);
  const coverage = evaluateCalibrationCoverageGate(cov);
  return { ...payload, coverage };
}

/**
 * compare:calibration CLI için kısa İngilizce blok (spesifikasyon çıktısı).
 */
export function formatCoverageGateCliSection(
  gate: CalibrationCoverageGateEvaluation,
): string {
  const b = gate.earlyExitBreakdown;
  const lines: string[] = [
    "=== DATASET COVERAGE ===",
    `Status: ${gate.status}`,
    `Full Path Rate: ${gate.fullDecisionPathRate}`,
    `Threshold Path Rate: ${gate.thresholdPathRate}`,
    `Deploy Candidate Rate: ${gate.deployCandidateRate}`,
    `Early Exit Rate: ${gate.earlyExitRate}`,
    "",
    "Early exit breakdown (share of all comparisons):",
    `  noTelemetry: ${(b.noTelemetryRate * 100).toFixed(1)}%`,
    `  doubleReject: ${(b.doubleRejectRate * 100).toFixed(1)}%`,
    `  noBetterBatch: ${(b.noBetterBatchRate * 100).toFixed(1)}%`,
    "",
  ];
  if (gate.outcomeStability !== undefined) {
    lines.push(`Outcome stability: ${gate.outcomeStability.toFixed(3)}`);
  }
  if (gate.deployDirectionStability !== undefined) {
    lines.push(
      `Deploy direction stability: ${gate.deployDirectionStability.toFixed(3)}`,
    );
  }
  if (
    gate.outcomeStability !== undefined ||
    gate.deployDirectionStability !== undefined
  ) {
    lines.push("");
  }
  if (gate.status === "BLOCK") {
    lines.push(
      "Dataset is insufficient. Calibration decisions are not reliable.",
    );
  } else if (gate.status === "WARNING") {
    lines.push("⚠ Dataset is weak for calibration decisions");
  } else if (gate.status === "OK") {
    lines.push("Dataset is usable for calibration.");
  } else {
    lines.push(
      "Dataset is strong and reliable for calibration decisions.",
    );
  }
  return lines.join("\n");
}

/**
 * Motor kararına kapsam kapısını uygular:
 * - BLOCK: tüm kararlarda güven none; DEPLOY → INSUFFICIENT_DATA
 * - WARNING: güven düşük
 */
export function applyReleaseDecisionWithCoverageGate(
  base: CalibrationReleaseDecisionResult,
  gate: CalibrationCoverageGateEvaluation,
): CalibrationReleaseDecisionResult {
  const deploy =
    base.decision === "DEPLOY_A" || base.decision === "DEPLOY_B";

  if (gate.status === "BLOCK") {
    const reasons = [...base.reasons, `Coverage gate: ${gate.message}`];
    const blockingRisks = [...base.blockingRisks, gate.message];
    if (deploy) {
      return {
        ...base,
        decision: "INSUFFICIENT_DATA",
        winnerBatchId: null,
        confidence: "none",
        reasons,
        blockingRisks,
      };
    }
    return {
      ...base,
      confidence: "none",
      reasons,
      blockingRisks,
    };
  }

  if (gate.status === "WARNING") {
    return {
      ...base,
      confidence: "low",
      reasons: [...base.reasons, `Coverage gate: ${gate.message}`],
    };
  }

  return base;
}
