import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import type { ReleaseDecisionKind } from "./calibrationDeploymentDecision";
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";
import type { CalibrationDecisionTraceResult } from "./traceCalibrationDecisionFlow";
import { traceCalibrationDecisionFlow } from "./traceCalibrationDecisionFlow";

export type CalibrationDatasetAssessment =
  | "insufficient"
  | "partial"
  | "usable"
  | "strong";

export interface CalibrationDatasetCoverageAggregate {
  noTelemetryCount: number;
  doubleRejectCount: number;
  noBetterBatchCount: number;
  winnerButNotAcceptCount: number;
  thresholdPathReachedCount: number;
  deployCandidateCount: number;
  blockingRiskPathCount: number;
  fullDecisionPathCount: number;
}

export interface CalibrationDatasetCoverageRates {
  thresholdPathRate: number;
  deployCandidateRate: number;
  fullDecisionPathRate: number;
}

export interface CalibrationDatasetCoverageResult {
  generatedAt: string;
  totalComparisons: number;
  coverage: CalibrationDatasetCoverageAggregate;
  rates: CalibrationDatasetCoverageRates;
  assessment: CalibrationDatasetAssessment;
  notes: string[];
  /**
   * Tam karar yolundaki (check_confidence_policy) örneklerde en sık görülen motor kararının sayısı.
   * fullDecisionPathCount === 0 iken yok.
   */
  dominantDecisionCount?: number;
  /**
   * En sık görülen finalDecision sayısı / fullDecisionPathCount — tam yol örneklerinde sonuç tutarlılığı.
   * fullDecisionPathCount === 0 iken yok.
   */
  outcomeStability?: number;
  /**
   * Tam yol örnekleri içinde yalnızca DEPLOY_A | DEPLOY_B için: max(countA,countB) / deploy sayısı.
   * deployCandidateCount === 0 veya tam yolda deploy yoksa yok.
   */
  deployDirectionStability?: number;
}

function stepOutcome(
  tr: CalibrationDecisionTraceResult,
  step: string,
): "pass" | "fail" | "skip" | undefined {
  const s = tr.trace.find((t) => t.step === step);
  return s?.outcome;
}

function hasStep(tr: CalibrationDecisionTraceResult, step: string): boolean {
  return tr.trace.some((t) => t.step === step);
}

function assessFromFullPathRate(rate: number): CalibrationDatasetAssessment {
  if (rate < 0.1) return "insufficient";
  if (rate < 0.25) return "partial";
  if (rate < 0.5) return "usable";
  return "strong";
}

function buildDeterministicNotes(
  total: number,
  assessment: CalibrationDatasetAssessment,
  rates: CalibrationDatasetCoverageRates,
  cov: CalibrationDatasetCoverageAggregate,
): string[] {
  const notes: string[] = [];
  if (total <= 0) {
    notes.push("Geçmişte karşılaştırma yok; kapsam ölçülemez.");
    return notes;
  }

  const fullPct = (rates.fullDecisionPathRate * 100).toFixed(1);
  const thrPct = (rates.thresholdPathRate * 100).toFixed(1);
  const depPct = (rates.deployCandidateRate * 100).toFixed(1);

  if (rates.fullDecisionPathRate < 0.25) {
    notes.push(
      `Geçmiş kayıtların sadece %${fullPct}'i tam karar yoluna giriyor (check_confidence_policy).`,
    );
  } else {
    notes.push(
      `Geçmiş kayıtların yaklaşık %${fullPct}'i tam karar yoluna giriyor (check_confidence_policy; fullDecisionPath).`,
    );
  }
  notes.push(
    `Eşik tabanlı kazanan yolu (ge50 ve sonrası) yaklaşık %${thrPct} kayıtta değerlendiriliyor (thresholdPathReached).`,
  );
  notes.push(
    `Motor deploy adayı (DEPLOY_A/B) oranı yaklaşık %${depPct} (deployCandidate).`,
  );

  if (assessment === "insufficient") {
    notes.push("Veri seti eşik tuning için yetersiz (fullDecisionPathRate < %10).");
    notes.push(
      "Önce telemetry’li ve better-batch üreten örnekler toplanmalı.",
    );
  } else if (assessment === "partial") {
    notes.push(
      "Kapsam sınırlı; eşik doğrulaması için daha fazla tam yol örneği gerekir (fullDecisionPathRate < %25).",
    );
  } else if (assessment === "usable") {
    notes.push(
      "Veri seti kısmen kullanılabilir; tam yol örnekleri artırılabilir (fullDecisionPathRate < %50).",
    );
  } else {
    notes.push(
      "Geçmiş, tam karar yolu ve deploy/hold ayrımı için yeterli örnek içeriyor (fullDecisionPathRate ≥ %50).",
    );
  }

  const early =
    cov.noTelemetryCount + cov.doubleRejectCount + cov.noBetterBatchCount;
  if (early / total > 0.5) {
    notes.push(
      `Karşılaştırmaların yaklaşık %${((early / total) * 100).toFixed(1)}'i telemetry / çift REJECT / better-batch öncesi sonlanıyor (${early}/${total}).`,
    );
  }

  return notes;
}

/**
 * Geçmiş karşılaştırma setinin eşik / kazanan / deploy değerlendirmesi için ne kadar uygun olduğunu ölçer (yalnızca ölçüm).
 */
export function analyzeCalibrationDatasetCoverage(
  history: CalibrationValidationHistory,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationDatasetCoverageResult {
  let noTelemetryCount = 0;
  let doubleRejectCount = 0;
  let noBetterBatchCount = 0;
  let winnerButNotAcceptCount = 0;
  let thresholdPathReachedCount = 0;
  let deployCandidateCount = 0;
  let blockingRiskPathCount = 0;
  let fullDecisionPathCount = 0;
  const fullPathFinalDecisions: ReleaseDecisionKind[] = [];

  for (const h of history.comparisons) {
    const payload = compareCalibrationBatches(h.batchA, h.batchB, thresholds);
    const tr = traceCalibrationDecisionFlow(payload, thresholds);

    const telem = stepOutcome(tr, "check_telemetry");
    const verdicts = stepOutcome(tr, "check_verdicts");
    const better = stepOutcome(tr, "check_better_batch");

    if (telem === "fail") {
      noTelemetryCount++;
    } else if (verdicts === "fail") {
      doubleRejectCount++;
    } else if (better === "fail") {
      noBetterBatchCount++;
    }

    if (hasStep(tr, "check_ge50_block")) {
      thresholdPathReachedCount++;
    }

    if (stepOutcome(tr, "check_winner_verdict") === "fail") {
      winnerButNotAcceptCount++;
    }

    if (stepOutcome(tr, "check_blocking_risks") === "fail") {
      blockingRiskPathCount++;
    }

    const fd = tr.finalDecision;
    if (fd === "DEPLOY_A" || fd === "DEPLOY_B") {
      deployCandidateCount++;
    }

    if (hasStep(tr, "check_confidence_policy")) {
      fullDecisionPathCount++;
      fullPathFinalDecisions.push(tr.finalDecision);
    }
  }

  const totalComparisons = history.comparisons.length;

  let dominantDecisionCount: number | undefined;
  let outcomeStability: number | undefined;
  if (fullDecisionPathCount > 0 && fullPathFinalDecisions.length > 0) {
    const byDecision = new Map<string, number>();
    for (const fd of fullPathFinalDecisions) {
      byDecision.set(fd, (byDecision.get(fd) ?? 0) + 1);
    }
    dominantDecisionCount = Math.max(...byDecision.values());
    outcomeStability = dominantDecisionCount / fullDecisionPathCount;
  }

  let deployDirectionStability: number | undefined;
  if (deployCandidateCount > 0) {
    const deployOnly = fullPathFinalDecisions.filter(
      (fd) => fd === "DEPLOY_A" || fd === "DEPLOY_B",
    );
    const nDeployInPath = deployOnly.length;
    if (nDeployInPath > 0) {
      let countA = 0;
      let countB = 0;
      for (const fd of deployOnly) {
        if (fd === "DEPLOY_A") countA++;
        else countB++;
      }
      deployDirectionStability = Math.max(countA, countB) / nDeployInPath;
    }
  }

  const safeDiv = (n: number) => (totalComparisons > 0 ? n / totalComparisons : 0);

  const rates: CalibrationDatasetCoverageRates = {
    thresholdPathRate: safeDiv(thresholdPathReachedCount),
    deployCandidateRate: safeDiv(deployCandidateCount),
    fullDecisionPathRate: safeDiv(fullDecisionPathCount),
  };

  const assessment = assessFromFullPathRate(rates.fullDecisionPathRate);

  const coverage: CalibrationDatasetCoverageAggregate = {
    noTelemetryCount,
    doubleRejectCount,
    noBetterBatchCount,
    winnerButNotAcceptCount,
    thresholdPathReachedCount,
    deployCandidateCount,
    blockingRiskPathCount,
    fullDecisionPathCount,
  };

  const notes = buildDeterministicNotes(
    totalComparisons,
    assessment,
    rates,
    coverage,
  );

  return {
    generatedAt: new Date().toISOString(),
    totalComparisons,
    coverage,
    rates,
    assessment,
    notes,
    ...(dominantDecisionCount !== undefined && outcomeStability !== undefined
      ? { dominantDecisionCount, outcomeStability }
      : {}),
    ...(deployDirectionStability !== undefined
      ? { deployDirectionStability }
      : {}),
  };
}
