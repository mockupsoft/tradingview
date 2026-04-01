import type { CalibrationDatasetCoverageResult } from "./analyzeCalibrationDatasetCoverage";

function pct(rate: number): string {
  return (rate * 100).toFixed(1);
}

function assessmentTr(a: CalibrationDatasetCoverageResult["assessment"]): string {
  switch (a) {
    case "insufficient":
      return "yetersiz (insufficient)";
    case "partial":
      return "kısmi (partial)";
    case "usable":
      return "kullanılabilir (usable)";
    case "strong":
      return "güçlü (strong)";
    default:
      return String(a);
  }
}

/**
 * Veri seti kapsamı için Türkçe özet (ölçüm raporu).
 */
export function formatCalibrationDatasetCoverage(
  result: CalibrationDatasetCoverageResult,
): string {
  const { totalComparisons, coverage, rates, assessment, notes } = result;
  const lines: string[] = [
    "--- Kalibrasyon veri seti kapsamı ---",
    `Toplam karşılaştırma: ${totalComparisons}`,
    `Değerlendirme (fullDecisionPathRate): ${assessmentTr(assessment)}`,
    "",
    "Oranlar:",
    `  thresholdPathRate: %${pct(rates.thresholdPathRate)} (kazanan yolunda ge50+ sonrası)`,
    `  deployCandidateRate: %${pct(rates.deployCandidateRate)} (DEPLOY_A / DEPLOY_B)`,
    `  fullDecisionPathRate: %${pct(rates.fullDecisionPathRate)} (check_confidence_policy'e kadar)`,
    "",
    "Sayılar:",
    `  noTelemetry: ${coverage.noTelemetryCount}`,
    `  doubleReject: ${coverage.doubleRejectCount}`,
    `  noBetterBatch: ${coverage.noBetterBatchCount}`,
    `  winnerButNotAccept: ${coverage.winnerButNotAcceptCount}`,
    `  thresholdPathReached: ${coverage.thresholdPathReachedCount}`,
    `  blockingRiskPath: ${coverage.blockingRiskPathCount}`,
    `  deployCandidate: ${coverage.deployCandidateCount}`,
    `  fullDecisionPath: ${coverage.fullDecisionPathCount}`,
    "",
    "Notlar:",
  ];

  for (const n of notes) {
    lines.push(`  • ${n}`);
  }

  return lines.join("\n");
}
