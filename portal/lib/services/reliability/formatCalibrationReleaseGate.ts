import type { CalibrationReleaseGateResult } from "./calibrationReleaseGate";

function statusTr(s: CalibrationReleaseGateResult["gateStatus"]): string {
  switch (s) {
    case "PASS":
      return "PASS";
    case "SOFT_FAIL":
      return "SOFT_FAIL (koşullu red)";
    case "HARD_FAIL":
      return "HARD_FAIL (sert red)";
    default:
      return s;
  }
}

function labelRecommended(
  id: string | null,
  batchA: string,
  batchB: string,
): string {
  if (!id) return "—";
  if (id === batchA) return `A (${id})`;
  if (id === batchB) return `B (${id})`;
  return id;
}

/**
 * Release gate çıktısı — operatör ve CI log için.
 */
export function formatCalibrationReleaseGate(
  gate: CalibrationReleaseGateResult,
  batchA: string,
  batchB: string,
): string {
  const lines: string[] = [];
  lines.push("=== Release gate ===");
  lines.push(`Durum: ${statusTr(gate.gateStatus)}`);
  lines.push(`Exit code: ${gate.exitCode}`);
  lines.push(`Release izni: ${gate.allowed ? "evet" : "hayır"}`);
  lines.push(`Karar: ${gate.decision}`);
  lines.push(
    `Önerilen batch: ${labelRecommended(gate.recommendedBatchId, batchA, batchB)}`,
  );
  lines.push("");
  lines.push("Özet:");
  lines.push(gate.summary);
  lines.push("");
  if (gate.blockingReasons.length > 0) {
    lines.push("Neden / bloklayıcılar:");
    for (const b of gate.blockingReasons) {
      lines.push(`- ${b}`);
    }
    lines.push("");
  }
  if (gate.warnings.length > 0) {
    lines.push("Uyarılar:");
    for (const w of gate.warnings) {
      lines.push(`- ${w}`);
    }
    lines.push("");
  }
  lines.push("Operatör aksiyonu:");
  for (const a of gate.operatorActions) {
    lines.push(`- ${a}`);
  }
  return lines.join("\n");
}
