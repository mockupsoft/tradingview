import type { CalibrationReleaseDecisionResult } from "./calibrationDeploymentDecision";

function confidenceTr(c: CalibrationReleaseDecisionResult["confidence"]): string {
  if (c === "high") return "yüksek";
  if (c === "medium") return "orta";
  if (c === "low") return "düşük";
  return "yok (veri seti güvenilir değil)";
}

function decisionTr(
  d: CalibrationReleaseDecisionResult["decision"],
  batchA: string,
  batchB: string,
): string {
  switch (d) {
    case "DEPLOY_A":
      return `BATCH A deploy edilmeli (${batchA})`;
    case "DEPLOY_B":
      return `BATCH B deploy edilmeli (${batchB})`;
    case "HOLD":
      return "Bekleme (HOLD) — otomatik deploy yok";
    case "REJECT_BOTH":
      return "İkisi de reddedilmeli (REJECT_BOTH)";
    case "INSUFFICIENT_DATA":
      return "Veri seti yetersiz — otomatik deploy yok (INSUFFICIENT_DATA)";
    default:
      return d;
  }
}

/**
 * Release kararı için kısa, net Türkçe özet.
 */
export function formatCalibrationDecision(
  result: CalibrationReleaseDecisionResult,
  batchA: string,
  batchB: string,
): string {
  const lines: string[] = [];
  lines.push("=== Deploy kararı (deterministik) ===");
  lines.push(`Karar: ${decisionTr(result.decision, batchA, batchB)}`);
  lines.push(
    `Güven: ${confidenceTr(result.confidence)}`,
  );
  if (result.winnerBatchId) {
    lines.push(`Kazanan batch id: ${result.winnerBatchId}`);
  } else {
    lines.push("Kazanan batch id: —");
  }
  lines.push("");
  lines.push("— Gerekçe —");
  for (const r of result.reasons) {
    lines.push(`• ${r}`);
  }
  lines.push("");
  if (result.blockingRisks.length > 0) {
    lines.push("— Risk / bloklayıcılar —");
    for (const b of result.blockingRisks) {
      lines.push(`• ${b}`);
    }
    lines.push("");
  }
  lines.push("— Özet metrikler —");
  const m = result.metricsUsed;
  lines.push(
    `ge50 R→U oranı: A %${(m.ge50RToURateA * 100).toFixed(2)} | B %${(m.ge50RToURateB * 100).toFixed(2)}`,
  );
  lines.push(
    `Global R→U oranı: A %${(m.globalRToURateA * 100).toFixed(2)} | B %${(m.globalRToURateB * 100).toFixed(2)}`,
  );
  lines.push(
    `Global U→R oranı: A %${(m.globalUToRRateA * 100).toFixed(2)} | B %${(m.globalUToRRateB * 100).toFixed(2)}`,
  );
  if (m.ge50RToURateWinner !== null) {
    lines.push(`Kazanan ge50 R→U: %${(m.ge50RToURateWinner * 100).toFixed(2)}`);
  }
  if (m.globalUToRRateWinner !== null) {
    lines.push(
      `Kazanan global U→R: %${(m.globalUToRRateWinner * 100).toFixed(2)}`,
    );
  }
  lines.push(`Sembol risk notu sayısı: ${m.symbolRiskNoteCount}`);
  lines.push("");
  lines.push("— Sonuç —");
  if (result.decision === "DEPLOY_A" || result.decision === "DEPLOY_B") {
    lines.push(
      result.confidence === "none"
        ? "Güven yok; bu deploy önerisi geçerli kabul edilmemeli."
        : result.confidence === "high"
          ? "Kontrollü deploy için uygun görünüyor; yine de canlı öncesi onay önerilir."
          : result.confidence === "medium"
            ? "Sınırlı güven; ek drift kontrolü veya ikinci tur recompute önerilir."
            : "Düşük güven; HOLD veya manuel inceleme tercih edin.",
    );
  } else if (result.decision === "HOLD") {
    lines.push("Şimdilik deploy yok; kriterler sağlanana kadar bekleyin.");
  } else if (result.decision === "INSUFFICIENT_DATA") {
    lines.push(
      "Geçmiş kalibrasyon kapsamı bu deploy kararı için yeterli değil; daha fazla tam-yol örnek toplayın.",
    );
  } else {
    lines.push("Bu eşik setleriyle deploy önerilmez.");
  }

  return lines.join("\n");
}
