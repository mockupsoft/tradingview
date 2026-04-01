import type { CalibrationComparisonPayload } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";
import {
  decideCalibrationWinner,
  type ReleaseDecisionKind,
} from "./calibrationDeploymentDecision";
import {
  buildCalibrationReleaseGate,
  type CalibrationGateStatus,
} from "./calibrationReleaseGate";

export type TraceStepOutcome = "pass" | "fail" | "skip";

export interface CalibrationDecisionTraceStep {
  step: string;
  outcome: TraceStepOutcome;
  detail: string;
}

export interface CalibrationDecisionTraceResult {
  finalDecision: ReleaseDecisionKind;
  gateStatus: CalibrationGateStatus;
  exitCode: number;
  winningBatchId: string | null;
  trace: CalibrationDecisionTraceStep[];
  dominantBlocker: string | null;
  decisiveSignals: string[];
  ignoredSignals: string[];
}

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

/**
 * decideCalibrationWinner ile aynı dallanma sırası; sonuç motor çıktısı ile doğrulanır.
 * Tuning yok; yalnızca açıklanabilirlik.
 */
export function traceCalibrationDecisionFlow(
  comparison: CalibrationComparisonPayload,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationDecisionTraceResult {
  const T = thresholds;
  const { batchA, statsA, statsB, decisionA, decisionB, comparison: cmp } =
    comparison;
  const { betterBatchId, symbolRiskNotes } = cmp;

  const trace: CalibrationDecisionTraceStep[] = [];
  const decisiveSignals: string[] = [];
  const ignoredSignals: string[] = [];

  const g50A = safeRate(statsA.buckets.ge50.rToU, statsA.buckets.ge50.n);
  const g50B = safeRate(statsB.buckets.ge50.rToU, statsB.buckets.ge50.n);
  const uGlobA = safeRate(statsA.uToR, statsA.totalRuns);
  const uGlobB = safeRate(statsB.uToR, statsB.totalRuns);
  const rGlobA = safeRate(statsA.rToU, statsA.totalRuns);
  const rGlobB = safeRate(statsB.rToU, statsB.totalRuns);

  const blockingRisks: string[] = [];

  const emptyBoth = statsA.totalRuns === 0 && statsB.totalRuns === 0;
  trace.push({
    step: "check_telemetry",
    outcome: emptyBoth ? "fail" : "pass",
    detail: emptyBoth
      ? "İki batch’te de telemetry satırı yok."
      : `En az bir batch’te telemetry var (A: ${statsA.totalRuns} satır, B: ${statsB.totalRuns} satır).`,
  });
  if (emptyBoth) {
    decisiveSignals.push("telemetry_yok");
    const canonical = decideCalibrationWinner(comparison, T);
    const gate = buildCalibrationReleaseGate(canonical, T);
    return finalizeTrace(
      trace,
      canonical,
      gate,
      decisiveSignals,
      ignoredSignals,
      "Veri yok — hiçbir eşik seti deploy edilmemeli.",
    );
  }

  const bothReject =
    decisionA.verdict === "REJECT" && decisionB.verdict === "REJECT";
  trace.push({
    step: "check_verdicts",
    outcome: bothReject ? "fail" : "pass",
    detail: bothReject
      ? "Her iki batch motor kararı REJECT."
      : `Batch A: ${decisionA.verdict}, Batch B: ${decisionB.verdict}.`,
  });
  if (bothReject) {
    decisiveSignals.push("iki_verdict_reject");
    const canonical = decideCalibrationWinner(comparison, T);
    const gate = buildCalibrationReleaseGate(canonical, T);
    return finalizeTrace(
      trace,
      canonical,
      gate,
      decisiveSignals,
      ignoredSignals,
      "İki değerlendirme de REJECT — eşikleri yeniden kalibre edin.",
    );
  }

  const noWinner = betterBatchId === null;
  trace.push({
    step: "check_better_batch",
    outcome: noWinner ? "fail" : "pass",
    detail: noWinner
      ? "Karşılaştırma betterBatchId seçmedi (null)."
      : `betterBatchId = ${betterBatchId}.`,
  });
  if (noWinner) {
    decisiveSignals.push("better_batch_null");
    const canonical = decideCalibrationWinner(comparison, T);
    const gate = buildCalibrationReleaseGate(canonical, T);
    return finalizeTrace(
      trace,
      canonical,
      gate,
      decisiveSignals,
      ignoredSignals,
      "Net kazanan yok — manuel inceleme veya yeni recompute.",
    );
  }

  const winnerIsA = betterBatchId === batchA;
  const winnerLabel = winnerIsA ? "A" : "B";
  const winnerStats = winnerIsA ? statsA : statsB;
  const winnerDecision = winnerIsA ? decisionA : decisionB;
  const g50W = safeRate(
    winnerStats.buckets.ge50.rToU,
    winnerStats.buckets.ge50.n,
  );
  const uGlobW = safeRate(winnerStats.uToR, winnerStats.totalRuns);

  trace.push({
    step: "check_winner_identity",
    outcome: "pass",
    detail: `Kazanan batch: ${winnerLabel} (${betterBatchId}).`,
  });

  const ge50Blocks =
    winnerStats.buckets.ge50.n >= T.ge50MinNForBlocking &&
    g50W > T.ge50RtoUBlockRatio;
  trace.push({
    step: "check_ge50_block",
    outcome: ge50Blocks ? "fail" : "pass",
    detail: ge50Blocks
      ? `Kazanan ge50 R→U %${(g50W * 100).toFixed(1)} > eşik %${(T.ge50RtoUBlockRatio * 100).toFixed(0)} (n=${winnerStats.buckets.ge50.n}).`
      : `Kazanan ge50 R→U %${(g50W * 100).toFixed(1)} eşik altında veya n < ${T.ge50MinNForBlocking} (n=${winnerStats.buckets.ge50.n}).`,
  });
  if (ge50Blocks) {
    blockingRisks.push(
      `Kazanan batch ge50 R→U oranı %${(g50W * 100).toFixed(1)} (eşik >%${(T.ge50RtoUBlockRatio * 100).toFixed(0)}).`,
    );
    decisiveSignals.push("ge50_r_to_u_block");
  } else {
    ignoredSignals.push("ge50_block_cleared");
  }

  const globalBlocks =
    winnerStats.totalRuns > 0 && uGlobW > T.globalUtoRBlockRatio;
  trace.push({
    step: "check_global_uto_r_block",
    outcome: globalBlocks ? "fail" : "pass",
    detail: globalBlocks
      ? `Kazanan global U→R %${(uGlobW * 100).toFixed(1)} > eşik %${(T.globalUtoRBlockRatio * 100).toFixed(0)}.`
      : `Kazanan global U→R %${(uGlobW * 100).toFixed(1)} eşik altında veya koşu yok.`,
  });
  if (globalBlocks) {
    blockingRisks.push(
      `Kazanan batch global U→R oranı %${(uGlobW * 100).toFixed(1)} (FP risk eşiği).`,
    );
    decisiveSignals.push("global_u_to_r_block");
  } else {
    ignoredSignals.push("global_uto_r_cleared");
  }

  let symbolWinnerBlocks = 0;
  for (const note of symbolRiskNotes) {
    const worseA = note.includes("oranı A") && note.includes("daha yüksek");
    const worseB = note.includes("oranı B") && note.includes("daha yüksek");
    const worseIsWinner =
      (winnerIsA && worseA) || (!winnerIsA && worseB);
    if (worseIsWinner) {
      symbolWinnerBlocks++;
      blockingRisks.push(
        `Sembol notu (kazanan tarafta U→R kötüleşmesi): ${note}`,
      );
    }
  }
  trace.push({
    step: "check_symbol_winner_notes",
    outcome: symbolWinnerBlocks > 0 ? "fail" : "pass",
    detail:
      symbolWinnerBlocks > 0
        ? `${symbolWinnerBlocks} sembol notu kazanan tarafı blokluyor.`
        : `Sembol notu yok veya kazanan tarafı etkilemiyor (toplam ${symbolRiskNotes.length} not).`,
  });
  if (symbolWinnerBlocks > 0) decisiveSignals.push("symbol_winner_regression");
  else ignoredSignals.push("symbol_winner_notes_cleared");

  const symbolNoteLineCount = blockingRisks.filter((b) =>
    b.startsWith("Sembol notu"),
  ).length;
  const manySymbol =
    symbolNoteLineCount >= T.symbolRiskConcentrationCount;
  trace.push({
    step: "check_symbol_concentration",
    outcome: manySymbol ? "fail" : "pass",
    detail: manySymbol
      ? `En az ${T.symbolRiskConcentrationCount} sembol notu — konsantrasyon riski eklenir.`
      : `Sembol konsantrasyon eşiği (${T.symbolRiskConcentrationCount}) aşılmadı.`,
  });
  if (manySymbol) {
    blockingRisks.push(
      "Birden fazla sembolde kazanan batch lehine U→R regresyonu — konsantrasyon riski.",
    );
    decisiveSignals.push("symbol_concentration");
  } else {
    ignoredSignals.push("symbol_concentration_cleared");
  }

  const winnerAccept = winnerDecision.verdict === "ACCEPT";
  trace.push({
    step: "check_winner_verdict",
    outcome: winnerAccept ? "pass" : "fail",
    detail: `Kazanan batch (${winnerLabel}) motor kararı: ${winnerDecision.verdict}.`,
  });
  if (!winnerAccept) {
    decisiveSignals.push("winner_not_accept");
    const canonical = decideCalibrationWinner(comparison, T);
    const gate = buildCalibrationReleaseGate(canonical, T);
    return finalizeTrace(
      trace,
      canonical,
      gate,
      decisiveSignals,
      ignoredSignals,
      canonical.blockingRisks[0] ?? "ACCEPT olmadan otomatik deploy yapılmaz.",
    );
  }

  const hasBlocking = blockingRisks.length > 0;
  trace.push({
    step: "check_blocking_risks",
    outcome: hasBlocking ? "fail" : "pass",
    detail: hasBlocking
      ? `${blockingRisks.length} bloklayıcı risk kaydı.`
      : "Bloklayıcı risk yok.",
  });
  if (hasBlocking) {
    decisiveSignals.push("blocking_risks_after_metrics");
    const canonical = decideCalibrationWinner(comparison, T);
    const gate = buildCalibrationReleaseGate(canonical, T);
    return finalizeTrace(
      trace,
      canonical,
      gate,
      decisiveSignals,
      ignoredSignals,
      blockingRisks[0] ?? "bloklayıcı risk",
    );
  }

  let confidence: "high" | "medium" | "low" = "high";
  if (
    winnerDecision.confidence < T.deployHighMinWinnerConfidence ||
    g50W > T.deployMediumMaxGe50RtoURatio
  ) {
    confidence = "medium";
  }
  if (
    winnerDecision.confidence < T.deployLowMaxWinnerConfidence ||
    (T.deployLowWhenSymbolRiskNotesNonEmpty && symbolRiskNotes.length > 0)
  ) {
    confidence = "low";
  }
  trace.push({
    step: "check_confidence_policy",
    outcome: "pass",
    detail: `Deploy güven etiketi: ${confidence} (motor güveni ${winnerDecision.confidence}, ge50 R→U ${(g50W * 100).toFixed(1)}%).`,
  });
  decisiveSignals.push(`deploy_path_${winnerIsA ? "a" : "b"}`);
  ignoredSignals.push("confidence_bands_evaluated");

  const canonical = decideCalibrationWinner(comparison, T);
  const gate = buildCalibrationReleaseGate(canonical, T);

  if (canonical.decision !== (winnerIsA ? "DEPLOY_A" : "DEPLOY_B")) {
    throw new Error(
      "traceCalibrationDecisionFlow: motor ile uyumsuzluk (iç hata).",
    );
  }

  return finalizeTrace(
    trace,
    canonical,
    gate,
    decisiveSignals,
    ignoredSignals,
    null,
  );
}

function finalizeTrace(
  trace: CalibrationDecisionTraceStep[],
  canonical: ReturnType<typeof decideCalibrationWinner>,
  gate: ReturnType<typeof buildCalibrationReleaseGate>,
  decisiveSignals: string[],
  ignoredSignals: string[],
  dominantHint: string | null,
): CalibrationDecisionTraceResult {
  const dominantBlocker =
    dominantHint ??
    (canonical.blockingRisks.length > 0 ? canonical.blockingRisks[0] : null);

  trace.push({
    step: "finalize_decision",
    outcome:
      canonical.decision === "DEPLOY_A" || canonical.decision === "DEPLOY_B"
        ? "pass"
        : "fail",
    detail: `Nihai karar: ${canonical.decision}${
      canonical.winnerBatchId ? ` (batch id: ${canonical.winnerBatchId})` : ""
    }.`,
  });

  trace.push({
    step: "check_release_gate",
    outcome: gate.gateStatus === "PASS" ? "pass" : "fail",
    detail: `Gate: ${gate.gateStatus}, exit ${gate.exitCode}. ${gate.summary}`,
  });

  return {
    finalDecision: canonical.decision,
    gateStatus: gate.gateStatus,
    exitCode: gate.exitCode,
    winningBatchId: canonical.winnerBatchId,
    trace,
    dominantBlocker,
    decisiveSignals: [...new Set(decisiveSignals)],
    ignoredSignals: [...new Set(ignoredSignals)],
  };
}
