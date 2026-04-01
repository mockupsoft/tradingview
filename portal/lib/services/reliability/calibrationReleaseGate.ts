import type {
  CalibrationReleaseDecisionResult,
  ReleaseDecisionKind,
} from "./calibrationDeploymentDecision";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import { getReleaseGateUncertaintyInterpretationBlockTr } from "./uncertaintyInterpretationPolicy";

export type CalibrationGateStatus = "PASS" | "SOFT_FAIL" | "HARD_FAIL";

export interface CalibrationReleaseGateResult {
  allowed: boolean;
  exitCode: number;
  gateStatus: CalibrationGateStatus;
  decision: ReleaseDecisionKind;
  recommendedBatchId: string | null;
  summary: string;
  blockingReasons: string[];
  warnings: string[];
  operatorActions: string[];
}

function buildOperatorActions(
  status: CalibrationGateStatus,
  d: CalibrationReleaseDecisionResult,
): string[] {
  const actions: string[] = [];
  if (status === "PASS") {
    actions.push(
      "Onaylı eşik setini hedef ortama taşıyın; release notuna batch id yazın.",
    );
    actions.push(
      "İlk 24–48 saat drift ve sembol kırılımı metriklerini izleyin.",
    );
    return actions;
  }
  if (status === "SOFT_FAIL") {
    if (d.decision === "INSUFFICIENT_DATA") {
      actions.push(
        "Kalibrasyon validasyon geçmişini genişletin (telemetry’li, better-batch üreten karşılaştırmalar).",
      );
      actions.push(
        "validate:calibration-decisions --coverage ile kapsamı ölçün; ardından --history ile compare:calibration tekrarlayın.",
      );
      return actions;
    }
    actions.push(
      "Threshold değişikliğini yeniden değerlendirin; gerekirse yeni recompute batch üretin.",
    );
    if (d.metricsUsed.symbolRiskNoteCount > 0) {
      actions.push(
        "Sembol bazlı regresyon notlarını tek tek inceleyin.",
      );
    }
    actions.push(
      "compare:calibration ve evaluate:calibration ile ikinci tur çalıştırın.",
    );
    return actions;
  }
  actions.push(
    "Telemetry veya kalibrasyon verisi olmadan release yapmayın.",
  );
  actions.push(
    "Eşikleri düşürün veya veri toplayıp iki batch için yeniden recompute çalıştırın.",
  );
  return actions;
}

/**
 * CI/CD ve operasyon için makine-okur kapı: karar sonucunu exit code ve duruma map eder.
 *
 * - PASS: DEPLOY_A | DEPLOY_B → exit 0
 * - SOFT_FAIL: HOLD → exit 20 (koşullu red, tekrar denenebilir)
 * - HARD_FAIL: REJECT_BOTH → exit 30 (sert red)
 */
export function buildCalibrationReleaseGate(
  decisionResult: CalibrationReleaseDecisionResult,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationReleaseGateResult {
  const T = thresholds;
  const { decision, winnerBatchId, blockingRisks, reasons, metricsUsed } =
    decisionResult;

  let gateStatus: CalibrationGateStatus;
  let exitCode: number;
  let allowed: boolean;

  if (decision === "DEPLOY_A" || decision === "DEPLOY_B") {
    gateStatus = "PASS";
    exitCode = T.gatePassExitCode;
    allowed = true;
  } else if (decision === "HOLD" || decision === "INSUFFICIENT_DATA") {
    gateStatus = "SOFT_FAIL";
    exitCode = T.gateSoftFailExitCode;
    allowed = false;
  } else {
    gateStatus = "HARD_FAIL";
    exitCode = T.gateHardFailExitCode;
    allowed = false;
  }

  const recommendedBatchId =
    decision === "DEPLOY_A" || decision === "DEPLOY_B"
      ? winnerBatchId
      : null;

  const blockingReasons: string[] =
    blockingRisks.length > 0
      ? [...blockingRisks]
      : !allowed
        ? [...reasons]
        : [];

  const warnings: string[] = [];
  if (allowed) {
    if (decisionResult.confidence === "medium") {
      warnings.push(
        "Kalibrasyon güveni orta; canlı öncesi ek drift kontrolü önerilir.",
      );
    }
    if (decisionResult.confidence === "low") {
      warnings.push(
        "Kalibrasyon güveni düşük; gate PASS olsa da manuel onay şart.",
      );
    }
    if (decisionResult.confidence === "none") {
      warnings.push(
        "Kalibrasyon güveni yok (coverage); bu çıktıya güvenmeyin.",
      );
    }
    if (metricsUsed.symbolRiskNoteCount > 0) {
      warnings.push(
        `Uyarı notu (bloklayıcı olmayan sembol satırı): ${metricsUsed.symbolRiskNoteCount} adet.`,
      );
    }
  }

  let summary: string;
  if (gateStatus === "PASS") {
    summary = `Release onaylı: ${decision} (önerilen batch id mevcut).`;
  } else if (decision === "INSUFFICIENT_DATA") {
    summary =
      "Release yapılamaz: geçmiş kalibrasyon veri seti bu karar için yeterince güvenilir değil (coverage gate).";
  } else if (gateStatus === "SOFT_FAIL") {
    summary =
      "Release şartları sağlanmadı (HOLD); eşik veya veri tarafında iyileştirme gerekir.";
  } else {
    summary =
      "Release reddedildi (iki batch de uygun değil veya veri yok).";
  }

  summary = `${summary}\n\n---\nUncertainty yorumlama (HL > SW > havuz):\n${getReleaseGateUncertaintyInterpretationBlockTr()}`;

  const operatorActions = buildOperatorActions(gateStatus, decisionResult);

  return {
    allowed,
    exitCode,
    gateStatus,
    decision,
    recommendedBatchId,
    summary,
    blockingReasons,
    warnings,
    operatorActions,
  };
}
