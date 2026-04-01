import { getUncertaintyInterpretationSummary } from "./uncertaintyInterpretationPolicy";
import type { ProductionScopeUncertaintyQualityResult } from "./validateUncertaintyHintPredictiveness";

function pct(x: number | null): string {
  if (x === null) return "n/a";
  return (x * 100).toFixed(1) + "%";
}

/**
 * Üretim kapsamı uncertainty — HL birincil, SW yapısal; toplu havuz ayrı blok.
 */
export function formatProductionScopeUncertaintyReport(
  r: ProductionScopeUncertaintyQualityResult,
): string {
  const lines: string[] = [];
  const { hl, sw, pooled } = r;

  lines.push("=== PRODUCTION-SCOPE UNCERTAINTY (OW hariç) ===");
  lines.push(`Durum: ${r.systemState}`);
  lines.push(`Özet: ${r.oneLineVerdict}`);
  if (r.swLikelyRealSampleWarning) {
    lines.push(`UYARI (SW örneklem): ${r.swLikelyRealSampleWarning}`);
  }
  lines.push("");

  lines.push("--- Birincil operasyonel sinyal: high vs low güven (HL) ---");
  lines.push(`Rol: ${hl.sectionRole}`);
  lines.push(
    `likely real: n=${hl.hlLikelyRealCount} | yön doğruluğu=${pct(hl.hlLikelyRealCorrectRate)}`,
  );
  lines.push(
    `uncertain: n=${hl.hlUncertainCount} | yön doğruluğu=${pct(hl.hlUncertainCorrectRate)}`,
  );
  lines.push(
    `Tüm HL ileri pencereleri: n=${hl.hlTotal} | aggregate=${pct(hl.hlAggregateCorrectRate)}`,
  );
  lines.push("");

  lines.push("--- Yapısal / destekleyici: STRONG vs WARNING (SW) ---");
  lines.push(`Rol: ${sw.sectionRole}`);
  lines.push(`Dikkat: ${sw.caution}`);
  lines.push(
    `likely real: n=${sw.swLikelyRealCount} | yön doğruluğu=${pct(sw.swLikelyRealCorrectRate)}`,
  );
  lines.push(
    `uncertain (tümü): n=${sw.swUncertainCount} | yön doğruluğu=${pct(sw.swUncertainCorrectRate)}`,
  );
  lines.push(
    `CI örtüşmesi (minN≥20, uncertain): n=${sw.swOverlapCount} | yön doğruluğu=${pct(sw.swOverlapCorrectRate)}`,
  );
  lines.push(
    `SW aggregate (HL ile KIYASLANMAZ): n=${sw.swTotal} | oran=${pct(sw.swAggregateCorrectRateNotComparableToHl)}`,
  );
  lines.push("");

  lines.push("--- Havuz (SW+HL birleşik) ---");
  lines.push(`Rol: ${pooled.sectionRole}`);
  lines.push(
    `likely real: n=${pooled.productionLikelyRealCount} | doğruluk=${pct(pooled.productionLikelyRealCorrectRate)} | effective=${pct(pooled.productionLikelyRealEffectiveCorrectRate)}`,
  );
  lines.push(
    `uncertain: n=${pooled.productionUncertainCount} | doğruluk=${pct(pooled.productionUncertainCorrectRate)}`,
  );
  lines.push(`çok belirsiz: n=${pooled.productionVeryUncertainCount}`);
  lines.push(
    `false-confidence (likely real): ${pct(pooled.productionFalseConfidenceRate)}`,
  );
  lines.push(
    `mean outcome (likely real): ${pooled.productionMeanOutcome != null ? pooled.productionMeanOutcome.toFixed(4) : "n/a"}`,
  );
  lines.push(
    `harmful rate (likely real): ${pct(pooled.productionHarmfulConfidenceRate)}`,
  );
  lines.push("");
  const pol = getUncertaintyInterpretationSummary();
  lines.push("--- Yorumlama (ağırlık: HL > SW > havuz) ---");
  lines.push(`Birincil sinyal: ${pol.dominantSignal} | Destek: ${pol.supportingSignal}`);
  lines.push(`Kural özeti: ${pol.oneLineReason}`);
  for (const rule of pol.operatorRules) {
    lines.push(`[${rule.id}] ${rule.action}`);
  }

  return lines.join("\n");
}
