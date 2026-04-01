import type { CalibrationComparisonArtifact } from "./calibrationComparisonArtifact";

/**
 * Operatör incelemesi için kısa Markdown özet.
 */
export function formatCalibrationArtifactMarkdown(
  artifact: CalibrationComparisonArtifact,
): string {
  const { batchA, batchB, compactSummary, releaseGate, decision } = artifact;
  const c = compactSummary;

  const lines: string[] = [];
  lines.push("# Kalibrasyon karşılaştırma raporu");
  lines.push("");
  lines.push(`- **Threshold profili:** \`${artifact.profileName}\``);
  lines.push(`- **Üretim zamanı (UTC):** ${artifact.generatedAt}`);
  lines.push(`- **Batch A:** \`${batchA}\``);
  lines.push(`- **Batch B:** \`${batchB}\``);
  lines.push("");
  if (artifact.coverageGate) {
    const g = artifact.coverageGate;
    lines.push("## Veri seti kapsamı (gate)");
    lines.push("");
    lines.push(`| Alan | Değer |`);
    lines.push(`|------|--------|`);
    lines.push(`| Status | \`${g.status}\` |`);
    lines.push(`| fullDecisionPathRate | ${g.fullDecisionPathRate} |`);
    lines.push(`| thresholdPathRate | ${g.thresholdPathRate} |`);
    lines.push(`| deployCandidateRate | ${g.deployCandidateRate} |`);
    lines.push(`| earlyExitRate | ${g.earlyExitRate} |`);
    if (g.outcomeStability !== undefined) {
      lines.push(`| outcomeStability | ${g.outcomeStability} |`);
    }
    if (g.deployDirectionStability !== undefined) {
      lines.push(
        `| deployDirectionStability | ${g.deployDirectionStability} |`,
      );
    }
    lines.push(`| isReliable | ${g.isReliable ? "evet" : "hayır"} |`);
    lines.push("");
    lines.push(g.message);
    lines.push("");
  }
  if (artifact.coverageImpact) {
    lines.push("## Kapsam etkisi");
    lines.push("");
    lines.push(`- **coverageImpact:** \`${artifact.coverageImpact}\``);
    lines.push("");
  }
  lines.push("## Sonuç");
  lines.push("");
  lines.push(`| Alan | Değer |`);
  lines.push(`|------|--------|`);
  lines.push(`| Karar | \`${c.decision}\` |`);
  lines.push(`| Release gate | \`${c.gateStatus}\` |`);
  lines.push(`| Release izni | ${c.allowed ? "evet" : "hayır"} |`);
  lines.push(
    `| Önerilen batch | ${c.recommendedBatchId ? `\`${c.recommendedBatchId}\`` : "—"} |`,
  );
  lines.push(`| Güven (kalibrasyon) | \`${c.confidence}\` |`);
  lines.push(`| Exit code | ${releaseGate.exitCode} |`);
  lines.push("");
  lines.push("## Özet");
  lines.push("");
  lines.push(releaseGate.summary);
  lines.push("");
  lines.push("## Bloklayıcılar");
  lines.push("");
  if (releaseGate.blockingReasons.length === 0) {
    lines.push("*(yok)*");
  } else {
    for (const b of releaseGate.blockingReasons) {
      lines.push(`- ${b}`);
    }
  }
  lines.push("");
  lines.push("## Uyarılar");
  lines.push("");
  if (releaseGate.warnings.length === 0) {
    lines.push("*(yok)*");
  } else {
    for (const w of releaseGate.warnings) {
      lines.push(`- ${w}`);
    }
  }
  lines.push("");
  lines.push("## Operatör aksiyonları");
  lines.push("");
  for (const a of releaseGate.operatorActions) {
    lines.push(`- ${a}`);
  }
  lines.push("");
  lines.push("## Ek");
  lines.push("");
  lines.push(
    `- Motor kararları: A=\`${decision.metricsUsed.verdictA}\` / B=\`${decision.metricsUsed.verdictB}\`; güven skorları: ${decision.metricsUsed.confidenceA} / ${decision.metricsUsed.confidenceB}`,
  );
  lines.push(
    `- Bloklayıcı sayısı (gate): ${c.blockerCount} · Uyarı sayısı: ${c.warningCount}`,
  );

  return lines.join("\n");
}
