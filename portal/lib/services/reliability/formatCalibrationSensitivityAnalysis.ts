import type {
  CalibrationSensitivityAnalysis,
  ThresholdImpactLevel,
} from "./analyzeCalibrationDecisionSensitivity";

const IMPACT_TR: Record<ThresholdImpactLevel, string> = {
  high: "yüksek",
  medium: "orta",
  low: "düşük",
  none: "yok / ölçülemiyor",
};

const KEY_TR: Record<string, string> = {
  ge50RtoUBlockRatio: "ge50 R→U blok oranı",
  globalUtoRBlockRatio: "global U→R blok oranı",
  symbolRiskBlocking: "sembol risk / konsantrasyon",
  confidencePolicy: "deploy güven politikası (motor + ge50 ara katman)",
};

function labelImpact(level: ThresholdImpactLevel): string {
  return IMPACT_TR[level];
}

/**
 * Duyarlılık analizi için kısa Türkçe özet (karar eşiği hassasiyeti; tuning değil).
 */
export function formatCalibrationSensitivityAnalysis(
  result: CalibrationSensitivityAnalysis,
): string {
  const { aggregate, thresholdImpact, dominantFactors, deadThresholds } = result;
  const pct = (x: number) => (x * 100).toFixed(1);
  const stablePct = pct(1 - aggregate.sensitivityScore);

  const lines: string[] = [];
  lines.push("=== Kalibrasyon kararı duyarlılık analizi ===");
  lines.push("");
  lines.push(
    `Kararların yaklaşık %${stablePct}'ı profil değişse bile aynı kalıyor (${aggregate.identicalDecisionsCount}/${aggregate.totalComparisons} satır).`,
  );
  if (aggregate.differingDecisionsCount > 0) {
    lines.push(
      `Profil farkıyla karar değişen satır: ${aggregate.differingDecisionsCount} (duyarlılık oranı %${pct(aggregate.sensitivityScore)}).`,
    );
  } else {
    lines.push(
      "Bu örneklemde üç profil de aynı kararı üretiyor; eşik farkları sonucu değiştirmiyor.",
    );
  }
  lines.push("");
  if (aggregate.differingDecisionsCount === 0) {
    lines.push(
      "default ile profil ayrışması yok (tüm profiller aynı karar); sıralama bu örneklem için anlamsız.",
    );
  } else {
    lines.push(
      `default ile en çok ayrışan profiller: ${aggregate.mostSensitiveProfiles.join(", ")}`,
    );
    lines.push(
      `En az ayrışan sıra: ${aggregate.leastSensitiveProfiles.join(", ")}`,
    );
  }
  lines.push("");
  lines.push("Eşik etkisi (metin + blok risklerinde profiller arası fark):");
  lines.push(
    `- ${KEY_TR.ge50RtoUBlockRatio}: ${labelImpact(thresholdImpact.ge50RtoUBlockRatio)}`,
  );
  lines.push(
    `- ${KEY_TR.globalUtoRBlockRatio}: ${labelImpact(thresholdImpact.globalUtoRBlockRatio)}`,
  );
  lines.push(
    `- ${KEY_TR.symbolRiskBlocking}: ${labelImpact(thresholdImpact.symbolRiskBlocking)}`,
  );
  lines.push(
    `- ${KEY_TR.confidencePolicy}: ${labelImpact(thresholdImpact.confidencePolicy)}`,
  );
  lines.push("");

  if (dominantFactors.length > 0) {
    lines.push(
      "Baskın faktörler (özet): " +
        dominantFactors.map((k) => KEY_TR[k] ?? k).join(", "),
    );
  } else {
    lines.push(
      "Belirgin tek baskın faktör yok; tüm kanallar düşük etkide.",
    );
  }

  lines.push("");
  if (deadThresholds.length > 0) {
    lines.push(
      "Bu veri setinde profiller arasında hiç fark üretmeyen / sinyal üretmeyen başlıklar: " +
        deadThresholds.map((k) => KEY_TR[k] ?? k).join(", "),
    );
  } else {
    lines.push(
      "En az bir satırda her ana başlık için profiller arası fark gözlemlendi.",
    );
  }

  lines.push("");
  if (thresholdImpact.ge50RtoUBlockRatio === "none") {
    lines.push(
      "ge50 R→U eşiği bu örneklemde kararları neredeyse hiç etkilemiyor (blok metni profiller arasında aynı kalıyor).",
    );
  }
  if (thresholdImpact.symbolRiskBlocking === "high") {
    lines.push(
      "Sembol bazlı risk notları tüm karar farklarını domine ediyor olabilir; sembol karşılaştırma eşiği profiller arasında değişiyor.",
    );
  }
  if (aggregate.differingDecisionsCount === 0) {
    lines.push(
      "Yorum: Daha anlamlı duyarlılık görmek için ge50/global U→R sınırına yakın batch çiftleri veya sembol notu üreten çiftler ekleyin.",
    );
  }

  return lines.join("\n");
}
