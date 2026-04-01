import type { CalibrationComparisonPayload } from "./compareCalibrationBatches";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";

export type ReleaseDecisionKind =
  | "DEPLOY_A"
  | "DEPLOY_B"
  | "HOLD"
  | "REJECT_BOTH"
  /** Geçmiş veri kapsamı yetersizken DEPLOY engellendi (coverage gate). */
  | "INSUFFICIENT_DATA";

export type DecisionConfidenceLevel = "high" | "medium" | "low" | "none";

export interface CalibrationReleaseDecisionResult {
  decision: ReleaseDecisionKind;
  winnerBatchId: string | null;
  confidence: DecisionConfidenceLevel;
  reasons: string[];
  blockingRisks: string[];
  metricsUsed: {
    betterBatchIdFromComparison: string | null;
    verdictA: string;
    verdictB: string;
    confidenceA: number;
    confidenceB: number;
    ge50RToURateA: number;
    ge50RToURateB: number;
    ge50RToURateWinner: number | null;
    globalUToRRateA: number;
    globalUToRRateB: number;
    globalRToURateA: number;
    globalRToURateB: number;
    globalUToRRateWinner: number | null;
    globalRToURateWinner: number | null;
    totalRunsA: number;
    totalRunsB: number;
    symbolRiskNoteCount: number;
  };
}

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

/**
 * Karşılaştırma sonucundan deterministik release sınıfı üretir.
 *
 * Kurallar (özet):
 * - REJECT_BOTH: telemetry yok VEYA iki batch de evaluateCalibration REJECT.
 * - HOLD: kazanan yok / belirsizlik VEYA kazanan ACCEPT değil VEYA bloklayıcı metrik var.
 * - DEPLOY_A / DEPLOY_B: kazanan batch ACCEPT, bloklayıcı risk yok, ge50 ve global U→R güvenli.
 */
export function decideCalibrationWinner(
  result: CalibrationComparisonPayload,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationReleaseDecisionResult {
  const T = thresholds;
  const { batchA, statsA, statsB, decisionA, decisionB, comparison } = result;
  const { betterBatchId, symbolRiskNotes } = comparison;

  const g50A = safeRate(statsA.buckets.ge50.rToU, statsA.buckets.ge50.n);
  const g50B = safeRate(statsB.buckets.ge50.rToU, statsB.buckets.ge50.n);
  const uGlobA = safeRate(statsA.uToR, statsA.totalRuns);
  const uGlobB = safeRate(statsB.uToR, statsB.totalRuns);
  const rGlobA = safeRate(statsA.rToU, statsA.totalRuns);
  const rGlobB = safeRate(statsB.rToU, statsB.totalRuns);

  const reasons: string[] = [];
  const blockingRisks: string[] = [];

  const emptyBoth = statsA.totalRuns === 0 && statsB.totalRuns === 0;
  if (emptyBoth) {
    reasons.push("İki batch’te de telemetry satırı yok; karşılaştırma geçersiz.");
    return {
      decision: "REJECT_BOTH",
      winnerBatchId: null,
      confidence: "low",
      reasons,
      blockingRisks: ["Veri yok — hiçbir eşik seti deploy edilmemeli."],
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: null,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: null,
        globalRToURateWinner: null,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  if (decisionA.verdict === "REJECT" && decisionB.verdict === "REJECT") {
    reasons.push(
      "Her iki batch için kalibrasyon motoru REJECT; üretim eşiği olarak ikisi de reddedildi.",
    );
    return {
      decision: "REJECT_BOTH",
      winnerBatchId: null,
      confidence: "low",
      reasons,
      blockingRisks: [
        "İki değerlendirme de REJECT — eşikleri yeniden kalibre edin.",
      ],
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: null,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: null,
        globalRToURateWinner: null,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  if (betterBatchId === null) {
    reasons.push(
      "Karşılaştırma ‘daha iyi batch’ seçmedi (betterBatchId=null); deploy kararı verilemez.",
    );
    return {
      decision: "HOLD",
      winnerBatchId: null,
      confidence: "low",
      reasons,
      blockingRisks: ["Net kazanan yok — manuel inceleme veya yeni recompute."],
      metricsUsed: {
        betterBatchIdFromComparison: null,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: null,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: null,
        globalRToURateWinner: null,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  const winnerIsA = betterBatchId === batchA;
  const winnerStats = winnerIsA ? statsA : statsB;
  const winnerDecision = winnerIsA ? decisionA : decisionB;
  const g50W = safeRate(
    winnerStats.buckets.ge50.rToU,
    winnerStats.buckets.ge50.n,
  );
  const uGlobW = safeRate(winnerStats.uToR, winnerStats.totalRuns);
  const rGlobW = safeRate(winnerStats.rToU, winnerStats.totalRuns);

  if (
    winnerStats.buckets.ge50.n >= T.ge50MinNForBlocking &&
    g50W > T.ge50RtoUBlockRatio
  ) {
    blockingRisks.push(
      `Kazanan batch ge50 R→U oranı %${(g50W * 100).toFixed(1)} (eşik >%${(T.ge50RtoUBlockRatio * 100).toFixed(0)}).`,
    );
  }
  if (winnerStats.totalRuns > 0 && uGlobW > T.globalUtoRBlockRatio) {
    blockingRisks.push(
      `Kazanan batch global U→R oranı %${(uGlobW * 100).toFixed(1)} (FP risk eşiği).`,
    );
  }

  for (const note of symbolRiskNotes) {
    const worseA = note.includes("oranı A") && note.includes("daha yüksek");
    const worseB = note.includes("oranı B") && note.includes("daha yüksek");
    const worseIsWinner =
      (winnerIsA && worseA) || (!winnerIsA && worseB);
    if (worseIsWinner) {
      blockingRisks.push(`Sembol notu (kazanan tarafta U→R kötüleşmesi): ${note}`);
    }
  }

  const manySymbolRegressions =
    blockingRisks.filter((b) => b.startsWith("Sembol notu")).length >=
    T.symbolRiskConcentrationCount;
  if (manySymbolRegressions) {
    blockingRisks.push(
      "Birden fazla sembolde kazanan batch lehine U→R regresyonu — konsantrasyon riski.",
    );
  }

  if (winnerDecision.verdict !== "ACCEPT") {
    reasons.push(
      `Kazanan batch (${winnerIsA ? "A" : "B"}) motor kararı: ${winnerDecision.verdict} (ACCEPT değil).`,
    );
    return {
      decision: "HOLD",
      winnerBatchId: betterBatchId,
      confidence: "low",
      reasons,
      blockingRisks:
        blockingRisks.length > 0
          ? blockingRisks
          : ["ACCEPT olmadan otomatik deploy yapılmaz."],
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: g50W,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: uGlobW,
        globalRToURateWinner: rGlobW,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  if (winnerDecision.confidence < T.deployHighMinWinnerConfidence) {
    reasons.push(
      `Kazanan batch güveni ${winnerDecision.confidence.toFixed(0)} < deploy tabanı ${T.deployHighMinWinnerConfidence} (ACCEPT gerekli ama zayıf güven).`,
    );
    return {
      decision: "HOLD",
      winnerBatchId: betterBatchId,
      confidence: "low",
      reasons,
      blockingRisks:
        blockingRisks.length > 0
          ? blockingRisks
          : [
              "Yüksek güven eşiği altında otomatik deploy yapılmaz (yanlış yönlü deploy riskini düşürür).",
            ],
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: g50W,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: uGlobW,
        globalRToURateWinner: rGlobW,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  const weakCompositeWinner = comparison.reasons.some((line) =>
    line.includes("Skorlar yakın"),
  );
  if (weakCompositeWinner) {
    reasons.push(
      "Karşılaştırma bileşik skarı belirsiz (Skorlar yakın); otomatik deploy yok.",
    );
    return {
      decision: "HOLD",
      winnerBatchId: betterBatchId,
      confidence: "low",
      reasons,
      blockingRisks:
        blockingRisks.length > 0
          ? blockingRisks
          : ["Bileşik skor farkı düşük (compare ile aynı belirsizlik bandı)."],
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: g50W,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: uGlobW,
        globalRToURateWinner: rGlobW,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  if (blockingRisks.length > 0) {
    reasons.push(
      "Kazanan batch ACCEPT ancak bloklayıcı riskler var; deploy durduruldu.",
    );
    return {
      decision: "HOLD",
      winnerBatchId: betterBatchId,
      confidence: "medium",
      reasons,
      blockingRisks,
      metricsUsed: {
        betterBatchIdFromComparison: betterBatchId,
        verdictA: decisionA.verdict,
        verdictB: decisionB.verdict,
        confidenceA: decisionA.confidence,
        confidenceB: decisionB.confidence,
        ge50RToURateA: g50A,
        ge50RToURateB: g50B,
        ge50RToURateWinner: g50W,
        globalUToRRateA: uGlobA,
        globalUToRRateB: uGlobB,
        globalRToURateA: rGlobA,
        globalRToURateB: rGlobB,
        globalUToRRateWinner: uGlobW,
        globalRToURateWinner: rGlobW,
        totalRunsA: statsA.totalRuns,
        totalRunsB: statsB.totalRuns,
        symbolRiskNoteCount: symbolRiskNotes.length,
      },
    };
  }

  reasons.push(
    `Kazanan batch ${winnerIsA ? "A" : "B"}: ACCEPT, ge50 ve global U→R güvenli, sembol bloklayıcı not yok.`,
  );

  const deploy: ReleaseDecisionKind = winnerIsA ? "DEPLOY_A" : "DEPLOY_B";
  let confidence: DecisionConfidenceLevel = "high";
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

  return {
    decision: deploy,
    winnerBatchId: betterBatchId,
    confidence,
    reasons,
    blockingRisks: [],
    metricsUsed: {
      betterBatchIdFromComparison: betterBatchId,
      verdictA: decisionA.verdict,
      verdictB: decisionB.verdict,
      confidenceA: decisionA.confidence,
      confidenceB: decisionB.confidence,
      ge50RToURateA: g50A,
      ge50RToURateB: g50B,
      ge50RToURateWinner: g50W,
      globalUToRRateA: uGlobA,
      globalUToRRateB: uGlobB,
      globalRToURateA: rGlobA,
      globalRToURateB: rGlobB,
      globalUToRRateWinner: uGlobW,
      globalRToURateWinner: rGlobW,
      totalRunsA: statsA.totalRuns,
      totalRunsB: statsB.totalRuns,
      symbolRiskNoteCount: symbolRiskNotes.length,
    },
  };
}
