import type { CalibrationThresholdTuningAnalysis } from "./analyzeCalibrationThresholdTuning";

const ASSESSMENT_TR: Record<string, string> = {
  healthy: "sağlıklı",
  too_strict: "fazla sert",
  too_loose: "fazla gevşek",
  mixed: "karışık",
};

const MODE_TR: Record<string, string> = {
  false_negative_heavy: "ağırlıkla false negative",
  false_positive_heavy: "ağırlıkla false positive",
  balanced: "dengeli",
  unclear: "belirsiz (örneklem küçük)",
};

/**
 * Eşik ayarı analizinin kısa Türkçe çıktısı.
 */
export function formatCalibrationThresholdTuningAnalysis(
  result: CalibrationThresholdTuningAnalysis,
): string {
  const lines: string[] = [];
  lines.push("=== Eşik ayarı analizi ===");
  lines.push("");
  lines.push(
    `Genel değerlendirme: ${ASSESSMENT_TR[result.overallAssessment] ?? result.overallAssessment}`,
  );
  lines.push(
    `Birincil hata modu: ${MODE_TR[result.primaryFailureMode] ?? result.primaryFailureMode}`,
  );
  lines.push("");

  lines.push("Öneriler:");
  for (const r of result.recommendations) {
    lines.push(`- [${r.severity.toUpperCase()}] ${r.title}`);
    lines.push(`  ${r.rationale}`);
    lines.push(`  → ${r.suggestedChange}`);
    lines.push(`  (Beklenen etki: ${r.expectedEffect})`);
    lines.push("");
  }

  lines.push("Eşik ipuçları:");
  const h = result.thresholdHints;
  const hintLine = (
    label: string,
    key: keyof typeof h,
  ) => {
    const x = h[key];
    if (!x) return;
    const dir =
      x.direction === "loosen"
        ? "gevşet"
        : x.direction === "tighten"
          ? "sıkılaştır"
          : "koru";
    lines.push(`- ${label}: ${dir} — ${x.currentProblem} (${x.note})`);
  };

  hintLine("ge50 R→U blok", "ge50RtoUBlock");
  hintLine("Global U→R blok", "globalUtoRBlock");
  hintLine("Sembol risk blok", "symbolRiskBlocking");
  hintLine("Güven politikası", "confidencePolicy");

  if (result.overallAssessment === "too_strict") {
    lines.push("");
    lines.push(
      "Özet: Sistem şu an fazla sert görünüyor; yanlış kararların çoğu false negative ise ge50 R→U blok eşiği ve sembol notu politikası önce gevşetilmeli.",
    );
  } else if (result.overallAssessment === "too_loose") {
    lines.push("");
    lines.push(
      "Özet: Sistem fazla gevşek; false positive baskınsa ge50 ve global U→R sıkılaştırılmalı, düşük güvende deploy kapatılmalı.",
    );
  } else if (result.overallAssessment === "healthy") {
    lines.push("");
    lines.push(
      "Özet: Mevcut kurallar bu örneklem için tutarlı; köklü eşik değişikliği şart değil.",
    );
  }

  return lines.join("\n");
}
