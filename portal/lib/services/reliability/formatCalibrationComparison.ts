import type { CalibrationComparisonPayload } from "./compareCalibrationBatches";

function fmtPctPoint(delta: number): string {
  const p = delta * 100;
  return (p >= 0 ? "+" : "") + p.toFixed(2);
}

function labelBatch(
  id: string | null,
  batchA: string,
  batchB: string,
): string {
  if (id === null) return "—";
  if (id === batchA) return `A (${id})`;
  if (id === batchB) return `B (${id})`;
  return id;
}

function deployLine(result: CalibrationComparisonPayload): string {
  const { batchA, batchB, decisionA, decisionB, comparison } = result;
  const { betterBatchId } = comparison;

  if (betterBatchId === null) {
    if (result.statsA.totalRuns === 0 && result.statsB.totalRuns === 0) {
      return "Deploy: Hayır — telemetry yok.";
    }
    if (decisionA.verdict === "REJECT" && decisionB.verdict === "REJECT") {
      return "Deploy: Hayır — her iki kalibrasyon da REJECT; eşikleri yeniden düzenleyin.";
    }
    return "Deploy: Hayır veya bekle — net ‘daha iyi’ batch yok; manuel inceleme.";
  }

  const d = betterBatchId === batchA ? decisionA : decisionB;
  if (d.verdict === "ACCEPT") {
    return `Deploy: Evet — önerilen batch ${labelBatch(betterBatchId, batchA, batchB)} (ACCEPT, güven ${d.confidence}).`;
  }
  if (d.verdict === "REVIEW") {
    return `Deploy: Şimdilik hayır — önerilen batch ${labelBatch(betterBatchId, batchA, batchB)} REVIEW; onay sonrası.`;
  }
  return `Deploy: Hayır — önerilen batch ${labelBatch(betterBatchId, batchA, batchB)} REJECT.`;
}

/**
 * Operatör için kısa Türkçe metin (çok satır).
 */
export function formatCalibrationComparison(
  result: CalibrationComparisonPayload,
): string {
  const { batchA, batchB, decisionA, decisionB, comparison } = result;
  const {
    betterBatchId,
    reasons,
    ge50Impact,
    globalDriftDelta,
    scoreDeltaComparison,
    symbolRiskNotes,
  } = comparison;

  const lines: string[] = [];

  lines.push("=== Kalibrasyon karşılaştırması ===");
  lines.push(`Batch A: ${batchA}`);
  lines.push(`Batch B: ${batchB}`);
  lines.push("");

  lines.push("— Karar özeti —");
  if (betterBatchId === null) {
    lines.push("Daha iyi batch: belirsiz / ikisi de üretim için uygun değil.");
  } else {
    const tag =
      betterBatchId === batchA
        ? "A"
        : betterBatchId === batchB
          ? "B"
          : "?";
    lines.push(
      `Daha iyi batch: ${tag} → ${betterBatchId}`,
    );
  }
  lines.push(`A değerlendirme: ${decisionA.verdict} (güven ${decisionA.confidence})`);
  lines.push(`B değerlendirme: ${decisionB.verdict} (güven ${decisionB.confidence})`);
  lines.push("");

  lines.push("— Neden —");
  for (const r of reasons) {
    lines.push(`• ${r}`);
  }
  lines.push("");

  lines.push("— ge50 etkisi —");
  lines.push(ge50Impact);
  lines.push("");

  lines.push("— Global drift (B − A oran farkı) —");
  const g = globalDriftDelta;
  lines.push(
    `R→U oranı: A %${(g.rToURateA * 100).toFixed(2)} | B %${(g.rToURateB * 100).toFixed(2)} (B−A: ${fmtPctPoint(g.rToURateBMinusA)} puan)`,
  );
  lines.push(
    `U→R oranı: A %${(g.uToRRateA * 100).toFixed(2)} | B %${(g.uToRRateB * 100).toFixed(2)} (B−A: ${fmtPctPoint(g.uToRRateBMinusA)} puan)`,
  );
  lines.push("");

  lines.push("— Ortalama skor farkı (telemetry) —");
  lines.push(
    `A avg Δ: ${scoreDeltaComparison.avgDeltaA.toFixed(2)} | B avg Δ: ${scoreDeltaComparison.avgDeltaB.toFixed(2)} (B−A: ${scoreDeltaComparison.diffBMinusA.toFixed(2)})`,
  );
  lines.push("");

  if (symbolRiskNotes.length > 0) {
    lines.push("— Sembol risk notları —");
    for (const n of symbolRiskNotes) {
      lines.push(`• ${n}`);
    }
    lines.push("");
  } else {
    lines.push("— Sembol risk notları — yok");
    lines.push("");
  }

  lines.push("— Deploy —");
  lines.push(deployLine(result));

  return lines.join("\n");
}
