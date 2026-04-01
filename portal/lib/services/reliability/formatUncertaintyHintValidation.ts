import { OK_VS_WARNING_NOT_OPERATIONALLY_MEASURABLE } from "./uncertaintyValidationProductionScope";
import type { UncertaintyHintValidationResult } from "./validateUncertaintyHintPredictiveness";

function pct(x: number): string {
  return (x * 100).toFixed(1) + "%";
}

/**
 * Hint öngörülebilirlik doğrulaması — operatör özet metni (Türkçe).
 */
export function formatUncertaintyHintValidationReport(
  r: UncertaintyHintValidationResult,
): string {
  const lines: string[] = [];
  const o = r.overall;
  const opt = r.options;

  lines.push("=== UNCERTAINTY HINT VALIDATION ===");
  lines.push(
    "Üretim karşılaştırmaları: STRONG↔WARNING, high↔low güven. OK↔WARNING araştırma amaçlıdır (mevcut kurallarda operasyonel ölçüm yok).",
  );
  lines.push(`Not (OK↔WARNING): ${OK_VS_WARNING_NOT_OPERATIONALLY_MEASURABLE}`);
  lines.push(`Üretim: ${r.generatedAt}`);
  lines.push(`Toplam karşılaştırma: ${r.totalComparisons}`);
  lines.push(
    `İleri pencere: H=${opt.forwardHorizonSkip} atlama, K=${opt.forwardWindowSize} uzunluk`,
  );
  lines.push(
    `Anlamlılık eşiği ε (|outcome|): ${pct(opt.outcomeEpsilon)} | zararlı outcome eşiği: ${pct(opt.harmfulOutcomeThreshold)}`,
  );
  lines.push(`Senaryo: ${r.scenarioHint}`);
  lines.push("");

  lines.push("--- Ana metrikler (tüm pairwise gözlemler, hint havuzu) ---");
  lines.push(
    `likelyRealCount: ${o.likelyRealCount} | likelyRealCorrectRate: ${o.likelyRealCorrectRate != null ? pct(o.likelyRealCorrectRate) : "n/a"} | effectiveCorrectRate: ${o.likelyRealEffectiveCorrectRate != null ? pct(o.likelyRealEffectiveCorrectRate) : "n/a"}`,
  );
  lines.push(
    `likelyReal_meanOutcome: ${o.likelyRealMeanOutcome != null ? o.likelyRealMeanOutcome.toFixed(4) : "n/a"} (oran farkı ölçeği)`,
  );
  lines.push(
    `uncertainCount: ${o.uncertainCount} | uncertainCorrectRate: ${o.uncertainCorrectRate != null ? pct(o.uncertainCorrectRate) : "n/a"} | uncertainMeanOutcome: ${o.uncertainMeanOutcome != null ? o.uncertainMeanOutcome.toFixed(4) : "n/a"}`,
  );
  lines.push(
    `veryUncertainCount: ${o.veryUncertainCount} | veryUncertainCorrectRate: ${o.veryUncertainCorrectRate != null ? pct(o.veryUncertainCorrectRate) : "n/a"} | veryUncertainMeanOutcome: ${o.veryUncertainMeanOutcome != null ? o.veryUncertainMeanOutcome.toFixed(4) : "n/a"}`,
  );
  lines.push(
    `falseConfidenceRate (likely real ama yanlış yön): ${o.falseConfidenceRate != null ? pct(o.falseConfidenceRate) : "n/a"}`,
  );
  lines.push(
    `harmfulConfidenceRate (likely real + outcome < -eşik): ${o.harmfulConfidenceRate != null ? pct(o.harmfulConfidenceRate) : "n/a"}`,
  );
  lines.push(
    `ignoredButWouldMatterRate (very uncertain ama büyük|outcome| + tutarlılık): ${o.ignoredButWouldMatterRate != null ? pct(o.ignoredButWouldMatterRate) : "n/a"} (${o.ignoredButWouldMatterCount}/${o.ignoredButWouldMatterDenominator})`,
  );
  lines.push(
    "Not: Özet havuz (likely real vb.) teknik olarak üç karşılaştırmayı birleştirir; üretim yorumu STRONG↔WARNING ve high↔low satırlarına dayanmalıdır.",
  );
  lines.push("");

  lines.push("--- Karşılaştırma bazında ---");
  for (const c of r.byComparison) {
    const researchTag = c.label.includes("OK vs WARNING")
      ? " [araştırma — üretim kapısı değil]"
      : "";
    lines.push(`• ${c.label}${researchTag}`);
    lines.push(`  örnek: ${c.sampleCount} | atlanan: ${c.skippedNoOutcome}`);
    lines.push(
      `  Spearman ρ (Δ vs ileri outcome): ${c.spearmanDeltaOutcome != null ? c.spearmanDeltaOutcome.toFixed(3) : "n/a"}`,
    );
    lines.push(`  ${c.rankAlignmentNote}`);
  }
  lines.push("");

  lines.push("--- Snapshot (en güvenilir = likely real) ---");
  lines.push(
    `değerlendirilen: ${r.snapshotValidation.reliableEvaluated} | yanıltıcı yön: ${r.snapshotValidation.reliableMisleadingCount}`,
  );
  lines.push("");

  lines.push("--- Operatör kuralları (eşikler) ---");
  const op = r.operatorRules;
  lines.push(
    `Rule1 Trust Gate (özet gizle): ${op.rule1TrustGateHideSummary ? "EVET" : "hayır"} (min doğruluk %${(op.thresholds.trustGateMinLikelyRealCorrectRate * 100).toFixed(0)})`,
  );
  lines.push(
    `Rule2 Kill switch (hint downgrade): ${op.rule2KillSwitchDowngradeHints ? "EVET" : "hayır"} (max false-confidence %${(op.thresholds.killSwitchMaxFalseConfidenceRate * 100).toFixed(0)})`,
  );
  lines.push(
    `Rule3 Suppression geçerli (very uncertain yok say): ${op.rule3SuppressionVeryUncertainValid ? "EVET" : "hayır"} (max kaçan sinyal %${(op.thresholds.suppressionMaxIgnoredButWouldMatterRate * 100).toFixed(0)})`,
  );
  lines.push(
    `Rule4 Danger (kırmızı): ${op.rule4DangerRedFlag ? "EVET" : "hayır"} (min harmful %${(op.thresholds.dangerMinHarmfulConfidenceRate * 100).toFixed(0)})`,
  );
  for (const note of op.notes) {
    lines.push(`  — ${note}`);
  }

  return lines.join("\n");
}
