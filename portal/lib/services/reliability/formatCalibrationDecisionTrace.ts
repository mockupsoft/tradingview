import type { CalibrationDecisionTraceResult } from "./traceCalibrationDecisionFlow";

const STEP_TR: Record<string, string> = {
  check_telemetry: "Telemetry kontrolü",
  check_verdicts: "Kalibrasyon verdict kontrolü (çift REJECT)",
  check_better_batch: "betterBatchId (kazanan seçimi)",
  check_winner_identity: "Kazanan batch",
  check_ge50_block: "ge50 R→U blok kontrolü",
  check_global_uto_r_block: "Global U→R blok kontrolü",
  check_symbol_winner_notes: "Sembol notları (kazanan taraf)",
  check_symbol_concentration: "Sembol konsantrasyon riski",
  check_winner_verdict: "Kazanan batch motor verdict (ACCEPT şartı)",
  check_blocking_risks: "Bloklayıcı risk özeti",
  check_confidence_policy: "Deploy güven etiketi",
  finalize: "Özet",
  finalize_decision: "Nihai karar",
  check_release_gate: "Release gate eşlemesi",
};

function stepTitle(step: string): string {
  return STEP_TR[step] ?? step;
}

function outcomeTr(o: string): string {
  if (o === "pass") return "geçti";
  if (o === "fail") return "kaldı";
  if (o === "skip") return "atlandı";
  return o;
}

/**
 * Karar izi için kısa Türkçe özet.
 */
export function formatCalibrationDecisionTrace(
  result: CalibrationDecisionTraceResult,
): string {
  const lines: string[] = [];
  lines.push("=== Karar izi ===");
  lines.push("");
  for (const t of result.trace) {
    lines.push(
      `- ${stepTitle(t.step)}: ${outcomeTr(t.outcome)} — ${t.detail}`,
    );
  }
  lines.push("");
  lines.push(`- Nihai karar: ${result.finalDecision}`);
  lines.push(`- Release gate: ${result.gateStatus} (exit ${result.exitCode})`);
  if (result.winningBatchId) {
    lines.push(`- Önerilen / kazanan batch id: ${result.winningBatchId}`);
  }
  lines.push("");
  if (result.dominantBlocker) {
    lines.push(`- Baskın bloklayıcı: ${result.dominantBlocker}`);
  } else {
    lines.push("- Baskın bloklayıcı: —");
  }
  if (result.decisiveSignals.length > 0) {
    lines.push(`- Belirleyici sinyaller: ${result.decisiveSignals.join(", ")}`);
  }
  return lines.join("\n");
}
