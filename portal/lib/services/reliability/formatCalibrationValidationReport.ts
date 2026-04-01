import type {
  CalibrationProfileComparisonRow,
  CalibrationValidationReport,
} from "./replayCalibrationDecisions";

const CATEGORY_TR: Record<string, string> = {
  no_data: "telemetry yok",
  both_reject_verdict: "iki batch REJECT",
  no_winner: "net kazanan yok",
  ge50_r_to_u: "ge50 R→U eşiği",
  global_u_to_r: "global U→R (FP risk)",
  symbol_regression: "sembol regresyon notları",
  winner_not_accept: "kazanan ACCEPT değil",
  blocking_risks_aggregate: "bloklayıcı riskler (birleşik)",
  hold_other: "HOLD (diğer)",
  reject_other: "REJECT (diğer)",
  deploy_path: "deploy yolu",
};

function topKey(record: Record<string, number>): string | null {
  let best: string | null = null;
  let max = 0;
  for (const [k, v] of Object.entries(record)) {
    if (v > max) {
      max = v;
      best = k;
    }
  }
  return max > 0 ? best : null;
}

/**
 * Kısa Türkçe özet + öneri maddeleri (insight odaklı).
 */
export function formatCalibrationValidationSummary(
  report: CalibrationValidationReport,
): string {
  const { metrics, patterns, profileName: pn } = report;
  const profileName = pn ?? "default";
  const pct = (x: number) => (x * 100).toFixed(1);
  const acc = pct(metrics.overallAccuracy);

  const worstWrong = topKey(
    wrongOnly(patterns.wrongDecisionByPrimaryBlocker),
  );
  const worstFn = topKey(patterns.falseNegativeByPrimaryBlocker);

  const worstLabel =
    (worstWrong && CATEGORY_TR[worstWrong]) ||
    (worstFn && CATEGORY_TR[worstFn]) ||
    "belirgin tek kaynak yok";

  const lines: string[] = [];
  lines.push(`Aktif threshold profili: ${profileName}`);
  lines.push("");
  lines.push(
    `Mevcut kurallar yaklaşık %${acc} genel doğrulukla çalışıyor; en büyük hata kaynağı: ${worstLabel}.`,
  );
  lines.push("");
  lines.push(`- Karşılaştırma sayısı: ${metrics.totalComparisons}`);
  lines.push(
    `- Yanlış deploy önerisi (FP): ${metrics.falsePositives} · Kaçırılan deploy (FN): ${metrics.falseNegatives}`,
  );
  lines.push(
    `- HOLD isabeti (neither için): ${pct(metrics.holdAccuracy)} · REJECT_BOTH isabeti (neither için): ${pct(metrics.rejectAccuracy)}`,
  );
  if (patterns.ge50FalseNegatives > 0) {
    const avg = patterns.avgGe50WinnerRateWhenGe50FalseNegative;
    lines.push(
      `- ge50 eşiğiyle ilişkili FN: ${patterns.ge50FalseNegatives}` +
        (avg != null
          ? ` (kazanan ge50 R→U ort. %${(avg * 100).toFixed(1)})`
          : ""),
    );
  }
  if (patterns.symbolFalseNegatives > 0) {
    lines.push(
      `- Sembol notuyla engellenen FN: ${patterns.symbolFalseNegatives}`,
    );
  }
  lines.push("");
  lines.push("Öneriler (eşikler):");
  lines.push(
    ...buildCalibrationThresholdRecommendations(report).map((s) => `- ${s}`),
  );

  return lines.join("\n");
}

function wrongOnly(
  record: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = { ...record };
  delete out.deploy_path;
  return out;
}

function buildCalibrationThresholdRecommendations(
  report: CalibrationValidationReport,
): string[] {
  const out: string[] = [];
  const { patterns, metrics } = report;

  if (metrics.falsePositives > metrics.falseNegatives) {
    out.push(
      "Deploy eşiği daha seçici olmalı: önce FP’yi azaltmak için ge50 R→U ve global U→R’yi sıkılaştırmayı veya düşük güvenliğe otomatik HOLD eklemeyi düşünün.",
    );
  } else if (metrics.falseNegatives > metrics.falsePositives) {
    out.push(
      "Deploy eşiği fazla sıkı olabilir: FN çoğunlukta ise ge50 R→U veya global U→R eşiklerini kademeli gevşetmeyi veya sembol notlarını tek bloklayıcı yerine uyarıya indirmeyi değerlendirin.",
    );
  }

  if (patterns.ge50FalseNegatives >= 2) {
    out.push(
      "ge50 R→U eşiği (%8) birçok gerçekten iyi deploy’u kesiyorsa; ge50 n’i yüksek senaryolarda eşiği dinamikleştirin veya sınırı veri hacmine göre ayarlayın.",
    );
  }

  if (patterns.symbolFalseNegatives >= 2) {
    out.push(
      "Sembol risk notları çok fazla HOLD üretiyorsa; tek sembolde kötüleşmeyi bloktan çıkarıp sadece çoklu regresyonda bloklayın.",
    );
  }

  if (patterns.falsePositivesBreakdown.wrongBatchRecommended > 0) {
    out.push(
      "Yanlış batch seçimi varsa; karşılaştırma ‘betterBatchId’ ile deploy yönünü birlikte doğrulayın (ge50 skor farkı veya sembol ağırlığı).",
    );
  }

  if (out.length === 0) {
    out.push(
      "Yeterli örnek yok veya dağılım dengeli; daha fazla etiketli geçmiş karşılaştırma ekleyin.",
    );
  }

  return out;
}

/**
 * Profil bazlı validasyon doğruluğunu yan yana kısa Türkçe tablo.
 */
export function formatCalibrationProfileComparisonSummary(
  rows: CalibrationProfileComparisonRow[],
): string {
  const lines: string[] = [];
  lines.push("=== Profil karşılaştırması (validasyon doğruluğu) ===");
  lines.push("");
  for (const r of rows) {
    const acc = (r.overallAccuracy * 100).toFixed(1);
    lines.push(
      `- ${r.profileName}: doğruluk %${acc} (${r.correctOverall}/${r.totalComparisons}) · FP ${r.falsePositives} · FN ${r.falseNegatives}`,
    );
  }
  return lines.join("\n");
}

/**
 * Release gate geçmiş doğrulama özeti (operatör, Türkçe).
 * Eski kayıtlı JSON’da `releaseGateQuality` yoksa kısa uyarı döner.
 */
export function formatReleaseGateDecisionQualitySummaryTr(
  report: CalibrationValidationReport,
): string {
  const q = report.releaseGateQuality;
  const d = report.diagnostics;
  if (!q || !d) {
    return "Release gate karar kalitesi bu raporda yok (replay çıktısını güncelleyin).";
  }
  const pct = (x: number) => (x * 100).toFixed(1);
  const overall = pct(report.metrics.overallAccuracy);
  const worst = d.topWrongRuleCategory;
  const worstTr =
    (worst && CATEGORY_TR[worst]) || worst || "belirgin tek kaynak yok";
  const lang =
    d.confidenceLanguageRead === "too_aggressive"
      ? "aşırı agresif"
      : d.confidenceLanguageRead === "too_weak"
        ? "fazla temkinli"
        : "dengeli";
  const lines: string[] = [];
  lines.push(
    `Mevcut release gate kararları %${overall} doğrulukla çalışıyor; en büyük hata kaynağı: ${worstTr}.`,
  );
  lines.push(
    `Güven tonu okuması: ${lang} · ton kalibrasyonu %${pct(q.confidenceToneAccuracy)} · HL-led deploy isabeti %${pct(q.hlLedDecisionAccuracy)} · SW-çelişkide HL’de kalınan deploy hata oranı %${pct(q.swDisagreementOverrideMistakeRate)}.`,
  );
  if (d.hlLedStrongDeployAccuracy != null) {
    lines.push(
      `Kuvvetli HL-led (yüksek güven) deploy isabeti: %${pct(d.hlLedStrongDeployAccuracy)}.`,
    );
  }
  if (d.notes.length > 0) {
    lines.push(...d.notes.map((s) => `Not: ${s}`));
  }
  return lines.join("\n");
}
