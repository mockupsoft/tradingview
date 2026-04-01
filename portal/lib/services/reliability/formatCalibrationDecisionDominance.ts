import type { CalibrationDecisionDominanceResult } from "./analyzeCalibrationDecisionDominance";

const STEP_LABEL_TR: Record<string, string> = {
  check_telemetry: "telemetry (veri yok)",
  check_verdicts: "çift REJECT",
  check_better_batch: "better batch seçilmedi",
  check_ge50_block: "ge50 R→U eşiği",
  check_global_uto_r_block: "global U→R eşiği",
  check_symbol_notes: "sembol notları / konsantrasyon",
  check_winner_verdict: "kazanan motor kararı (ACCEPT değil)",
  check_blocking_risks: "bloklayıcı riskler",
  check_confidence_policy: "güven politikası (deploy yolu)",
  finalize: "nihai karar / gate öncesi özet",
};

function pct(n: number, total: number): string {
  if (total <= 0) return "0";
  return ((n / total) * 100).toFixed(1);
}

function classificationLabelTr(
  c: CalibrationDecisionDominanceResult["classification"],
): string {
  switch (c) {
    case "thresholds_rarely_used":
      return "eşikler nadiren devreye giriyor (thresholdUsageRate < %20)";
    case "single_rule_dominance":
      return "tek kural baskın (tek adım >%50)";
    case "distributed_decision":
      return "karar dağıtılmış (tek adım çoğunluk değil)";
    default:
      return String(c);
  }
}

/**
 * Dominance analizi için Türkçe özet (satır satır, örnek çıktı stili).
 */
export function formatCalibrationDecisionDominance(
  result: CalibrationDecisionDominanceResult,
): string {
  const { totalComparisons, earlyExitCount, thresholdUsageRate } = result;
  const thrPct = (thresholdUsageRate * 100).toFixed(1);
  const earlyPct = pct(earlyExitCount, totalComparisons);
  const dom = result.mostDominantStep;
  const domLabel = STEP_LABEL_TR[dom] ?? dom;
  const domCount = result.dominanceByStep[dom as keyof typeof result.dominanceByStep] ?? 0;
  const domSharePct = pct(domCount, totalComparisons);

  const tel = result.dominanceByStep.check_telemetry;
  const telPct = pct(tel, totalComparisons);

  const lines: string[] = [
    "--- Kalibrasyon karar dominansı ---",
    `Toplam karşılaştırma: ${totalComparisons}`,
    `Sınıflandırma: ${classificationLabelTr(result.classification)}`,
    "",
    `Kararların yaklaşık %${earlyPct}'i telemetry / çift REJECT / better-batch null gibi erken çıkışlarda sonlanıyor (earlyExitCount=${earlyExitCount}).`,
  ];

  if (tel > 0) {
    lines.push(
      `Kararların yaklaşık %${telPct}'i telemetry eksikliği nedeniyle erken aşamada sonlanıyor (check_telemetry=${tel}).`,
    );
  }

  lines.push(
    `Eşik tabanlı adımlar (ge50 bloğu dahil kazanan yolu) yaklaşık %${thrPct} vakada değerlendiriliyor (thresholdUsageRate).`,
    `En çok tekrarlayan baskın adım: ${dom} (${domLabel}) — ${domCount} kez (~%${domSharePct}).`,
  );

  if (result.classification === "single_rule_dominance") {
    lines.push(
      `Sistem tek bir kural tarafından domine ediliyor: ${dom}`,
    );
  }

  if (result.classification === "thresholds_rarely_used") {
    lines.push(
      `Threshold kontrolleri sadece %${thrPct} vakada çalışıyor; çoğu karar erken aşamada sonlanıyor.`,
    );
  }

  lines.push("", "Adım dağılımı (dominanceByStep):");
  for (const [k, v] of Object.entries(result.dominanceByStep)) {
    if (v > 0) {
      lines.push(`  ${k}: ${v} (~%${pct(v, totalComparisons)})`);
    }
  }

  return lines.join("\n");
}
