import type { CalibrationDecision } from "./calibrationDecision";
import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type {
  CalibrationReleaseDecisionResult,
  ReleaseDecisionKind,
} from "./calibrationDeploymentDecision";
import { decideCalibrationWinner } from "./calibrationDeploymentDecision";
import type { CalibrationBatchStats } from "./calibrationTypes";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import {
  getCalibrationThresholdProfile,
  type CalibrationThresholdProfileName,
} from "./calibrationDecisionThresholds";
import { buildCalibrationReleaseGate } from "./calibrationReleaseGate";

/** Gerçekleşen sonuç: hangi batch’in deploy edilmesi doğruymuş (sonradan ölçülen). */
export type HindsightOptimal = "deploy_a" | "deploy_b" | "neither";

export interface HistoricalRealizedPerformance {
  pnlA?: number;
  pnlB?: number;
  hitRateA?: number;
  hitRateB?: number;
  notes?: string;
}

export interface HistoricalComparisonOutcome {
  id?: string;
  batchA: string;
  batchB: string;
  hindsightOptimal: HindsightOptimal;
  realized?: HistoricalRealizedPerformance;
}

export interface CalibrationValidationHistory {
  comparisons: HistoricalComparisonOutcome[];
}

export interface ReplayRowDetail {
  id?: string;
  batchA: string;
  batchB: string;
  hindsightOptimal: HindsightOptimal;
  predicted: ReleaseDecisionKind;
  gateStatus: string;
  gateExitCode: number;
  match: boolean;
  falsePositive: boolean;
  falseNegative: boolean;
  primaryBlockerCategory: string;
  confidence: string;
  ge50WinnerRate: number | null;
  symbolRiskNoteCount: number;
  /**
   * Karşılaştırma yüksek-işlem segmentinde (ge50) daha düşük R→U tarafı ile betterBatchId örtüşüyor
   * (HL birincil sinyal ile uyum proxy’si; uncertainty HL ile aynı değildir).
   */
  hlDominant?: boolean;
  /**
   * Motor skorları (verdict+confidence) ile ge50 kazananı farklı tarafları işaret ediyor (SW/destek proxy’si).
   */
  swDisagreesWithHl?: boolean;
}

export interface CalibrationValidationPatterns {
  /** Tüm yanlış tahminlerde birincil blok kategorisi sayıları */
  wrongDecisionByPrimaryBlocker: Record<string, number>;
  /** False negative: deploy gerekirdi ama verilmedi */
  falseNegativeByPrimaryBlocker: Record<string, number>;
  falsePositivesBreakdown: {
    shouldNotDeployButRecommended: number;
    wrongBatchRecommended: number;
  };
  ge50FalseNegatives: number;
  avgGe50WinnerRateWhenGe50FalseNegative: number | null;
  symbolFalseNegatives: number;
}

export interface ConfidenceCalibrationSlice {
  n: number;
  accuracy: number;
}

export interface AvgConfidenceVsAccuracy {
  avgConfidenceWhenCorrect: number;
  avgConfidenceWhenWrong: number;
  byLevel: {
    high: ConfidenceCalibrationSlice;
    medium: ConfidenceCalibrationSlice;
    low: ConfidenceCalibrationSlice;
  };
}

export interface CalibrationValidationMetrics {
  totalComparisons: number;
  correctOverall: number;
  overallAccuracy: number;
  correctDeployDecisions: number;
  incorrectDeployDecisions: number;
  falsePositives: number;
  falseNegatives: number;
  holdAccuracy: number;
  rejectAccuracy: number;
  avgConfidenceVsAccuracy: AvgConfidenceVsAccuracy;
}

/**
 * Release gate / deploy kararlarının gerçekleşen hindsight ile hizası (tek sayı paketi).
 * HL/SW alanları compareCalibrationBatches içindeki ge50 kazananı vs verdict skoru proxy’sidir.
 */
export interface ReleaseGateDecisionQualityMetrics {
  totalComparisons: number;
  deployDecisions: number;
  holdDecisions: number;
  rejectBothDecisions: number;
  correctDeployDecisions: number;
  incorrectDeployDecisions: number;
  correctHoldDecisions: number;
  incorrectHoldDecisions: number;
  correctRejectBothDecisions: number;
  incorrectRejectBothDecisions: number;
  falsePositiveDeployRate: number;
  falseNegativeHoldRate: number;
  /** Yüksek/orta güvenle yanlış tahmin cezalandırılan, düşük güven doğru “temkinli” sayılan ton kalibrasyonu */
  confidenceToneAccuracy: number;
  /** betterBatchId === ge50Winner olan deploy satırlarında isabet */
  hlLedDecisionAccuracy: number;
  /**
   * SW (verdict) ge50 ile çelişse de deploy ge50 tarafında kaldığında hata oranı
   * (politikanın HL’yi aşırı baskılamaması senaryosu).
   */
  swDisagreementOverrideMistakeRate: number;
}

export interface CalibrationValidationDiagnostics {
  topWrongRuleCategory: string | null;
  confidenceLanguageRead: "too_aggressive" | "too_weak" | "balanced";
  /** betterBatchId ≠ ge50Winner (bileşik skor ge50’yi geçti) — SW/verdict ağırlığı şüphesi */
  swOverweightingSuspectCount: number;
  /** hlDominant + high confidence + deploy satırlarında isabet */
  hlLedStrongDeployAccuracy: number | null;
  notes: string[];
}

export interface CalibrationValidationReport {
  generatedAt: string;
  /** Eski kayıtlarda yoksa `default` kabul edilir */
  profileName?: CalibrationThresholdProfileName | "custom";
  metrics: CalibrationValidationMetrics;
  patterns: CalibrationValidationPatterns;
  rows: ReplayRowDetail[];
  /** `replayCalibrationDecisions` v2+: geçmiş release gate karar kalitesi */
  releaseGateQuality?: ReleaseGateDecisionQualityMetrics;
  diagnostics?: CalibrationValidationDiagnostics;
}

export interface ReplayCalibrationOptions {
  profile?: CalibrationThresholdProfileName;
  thresholds?: CalibrationDecisionThresholds;
}

function resolveReplayThresholds(options?: ReplayCalibrationOptions): {
  thresholds: CalibrationDecisionThresholds;
  profileName: CalibrationThresholdProfileName | "custom";
} {
  if (options?.thresholds) {
    return { thresholds: options.thresholds, profileName: "custom" };
  }
  const name = options?.profile;
  return {
    thresholds: getCalibrationThresholdProfile(name),
    profileName: name ?? "default",
  };
}

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

function verdictRankVerdict(v: CalibrationDecision["verdict"]): number {
  if (v === "ACCEPT") return 3;
  if (v === "REVIEW") return 2;
  return 1;
}

function ge50WinnerFromStats(
  batchA: string,
  batchB: string,
  statsA: CalibrationBatchStats,
  statsB: CalibrationBatchStats,
): string | null {
  const ge50A = statsA.buckets.ge50;
  const ge50B = statsB.buckets.ge50;
  const ge50RToURateA = safeRate(ge50A.rToU, ge50A.n);
  const ge50RToURateB = safeRate(ge50B.rToU, ge50B.n);
  if (ge50RToURateA + 1e-9 < ge50RToURateB) return batchA;
  if (ge50RToURateB + 1e-9 < ge50RToURateA) return batchB;
  return null;
}

function verdictSoftWinner(
  batchA: string,
  batchB: string,
  decisionA: CalibrationDecision,
  decisionB: CalibrationDecision,
): string | null {
  const scoreA =
    verdictRankVerdict(decisionA.verdict) * 15 + decisionA.confidence * 0.2;
  const scoreB =
    verdictRankVerdict(decisionB.verdict) * 15 + decisionB.confidence * 0.2;
  const diff = scoreA - scoreB;
  if (Math.abs(diff) < 1e-9) return null;
  return diff > 0 ? batchA : batchB;
}

function toneCalibrationMatch(match: boolean, confidence: string): boolean {
  if (match) return true;
  if (confidence === "low" || confidence === "none") return true;
  return false;
}

function topWrongCategoryKey(
  record: Record<string, number>,
): string | null {
  let best: string | null = null;
  let max = 0;
  for (const [k, v] of Object.entries(record)) {
    if (k === "deploy_path") continue;
    if (v > max) {
      max = v;
      best = k;
    }
  }
  return max > 0 ? best : null;
}

function buildCalibrationValidationDiagnostics(
  patterns: CalibrationValidationPatterns,
  metrics: CalibrationValidationMetrics,
  opts: {
    swOverweightingSuspectCount: number;
    hlStrongTotal: number;
    hlStrongCorrect: number;
  },
): CalibrationValidationDiagnostics {
  const worstWrong = topWrongCategoryKey(patterns.wrongDecisionByPrimaryBlocker);
  const avgW = metrics.avgConfidenceVsAccuracy.avgConfidenceWhenWrong;
  const avgC = metrics.avgConfidenceVsAccuracy.avgConfidenceWhenCorrect;
  let confidenceLanguageRead: CalibrationValidationDiagnostics["confidenceLanguageRead"] =
    "balanced";
  if (avgW > avgC + 0.05) {
    confidenceLanguageRead = "too_aggressive";
  } else if (avgW + 0.05 < avgC) {
    confidenceLanguageRead = "too_weak";
  }
  const notes: string[] = [];
  if (opts.swOverweightingSuspectCount > 0) {
    notes.push(
      `ge50 kazananından farklı batch seçilen ${opts.swOverweightingSuspectCount} karşılaştırma: bileşik skorda SW/verdict ağırlığı şüphesi (HL birincil proxy ile çelişebilir).`,
    );
  }
  return {
    topWrongRuleCategory: worstWrong,
    confidenceLanguageRead,
    swOverweightingSuspectCount: opts.swOverweightingSuspectCount,
    hlLedStrongDeployAccuracy:
      opts.hlStrongTotal > 0 ? opts.hlStrongCorrect / opts.hlStrongTotal : null,
    notes,
  };
}

const CONF_SCORE: Record<string, number> = {
  high: 1,
  medium: 0.66,
  low: 0.33,
  none: 0,
};

function confidenceNumeric(c: string): number {
  return CONF_SCORE[c] ?? 0.5;
}

export function predictionMatchesHindsight(
  predicted: ReleaseDecisionKind,
  hindsight: HindsightOptimal,
): boolean {
  if (hindsight === "neither") {
    return (
      predicted === "HOLD" ||
      predicted === "REJECT_BOTH" ||
      predicted === "INSUFFICIENT_DATA"
    );
  }
  if (hindsight === "deploy_a") return predicted === "DEPLOY_A";
  if (hindsight === "deploy_b") return predicted === "DEPLOY_B";
  return false;
}

export function isDeployPredicted(predicted: ReleaseDecisionKind): boolean {
  return predicted === "DEPLOY_A" || predicted === "DEPLOY_B";
}

export function isFalsePositive(
  predicted: ReleaseDecisionKind,
  hindsight: HindsightOptimal,
): boolean {
  if (!isDeployPredicted(predicted)) return false;
  if (hindsight === "neither") return true;
  if (hindsight === "deploy_a" && predicted === "DEPLOY_B") return true;
  if (hindsight === "deploy_b" && predicted === "DEPLOY_A") return true;
  return false;
}

export function isFalseNegative(
  predicted: ReleaseDecisionKind,
  hindsight: HindsightOptimal,
): boolean {
  if (hindsight === "neither") return false;
  return (
    predicted === "HOLD" ||
    predicted === "REJECT_BOTH" ||
    predicted === "INSUFFICIENT_DATA"
  );
}

/**
 * Karar metninden basit kategori (hata kökü analizi için).
 */
export function primaryBlockerCategory(
  d: CalibrationReleaseDecisionResult,
): string {
  const r = d.reasons.join(" | ");
  const b = d.blockingRisks.join(" | ");

  if (d.decision === "REJECT_BOTH") {
    if (r.includes("telemetry") || r.includes("satırı yok")) return "no_data";
    if (r.includes("REJECT")) return "both_reject_verdict";
    return "reject_other";
  }

  if (d.decision === "INSUFFICIENT_DATA") {
    return "coverage_insufficient";
  }

  if (d.decision === "HOLD") {
    if (r.includes("betterBatchId=null") || r.includes("seçmedi"))
      return "no_winner";
    if (b.includes("ge50") || b.includes("R→U oranı"))
      return "ge50_r_to_u";
    if (b.includes("global U→R") || b.includes("FP risk"))
      return "global_u_to_r";
    if (b.includes("Sembol notu") || b.includes("Birden fazla sembol"))
      return "symbol_regression";
    if (r.includes("ACCEPT değil")) return "winner_not_accept";
    if (b.includes("bloklayıcı risk") || r.includes("bloklayıcı"))
      return "blocking_risks_aggregate";
    return "hold_other";
  }

  return "deploy_path";
}

function falsePositiveBreakdown(
  predicted: ReleaseDecisionKind,
  hindsight: HindsightOptimal,
): { shouldNotDeployButRecommended: number; wrongBatchRecommended: number } {
  if (!isFalsePositive(predicted, hindsight)) {
    return { shouldNotDeployButRecommended: 0, wrongBatchRecommended: 0 };
  }
  if (hindsight === "neither") {
    return { shouldNotDeployButRecommended: 1, wrongBatchRecommended: 0 };
  }
  return { shouldNotDeployButRecommended: 0, wrongBatchRecommended: 1 };
}

/**
 * Geçmiş batch çiftleri için motoru yeniden çalıştırır; gerçekleşen sonuçla karşılaştırır.
 */
export function replayCalibrationDecisions(
  history: CalibrationValidationHistory,
  options?: ReplayCalibrationOptions,
): CalibrationValidationReport {
  const { thresholds, profileName } = resolveReplayThresholds(options);
  const rows: ReplayRowDetail[] = [];

  let correctOverall = 0;
  let correctDeployDecisions = 0;
  let incorrectDeployDecisions = 0;
  let falsePositives = 0;
  let falseNegatives = 0;

  let holdPred = 0;
  let holdCorrect = 0;
  let rejectPred = 0;
  let rejectCorrect = 0;

  const wrongDecisionByPrimaryBlocker: Record<string, number> = {};
  const falseNegativeByPrimaryBlocker: Record<string, number> = {};
  let fpShouldNot = 0;
  let fpWrongBatch = 0;

  let ge50FnCount = 0;
  let ge50FnRateSum = 0;
  let symbolFnCount = 0;

  const confWhenCorrect: number[] = [];
  const confWhenWrong: number[] = [];

  const byLevel = {
    high: { n: 0, correct: 0 },
    medium: { n: 0, correct: 0 },
    low: { n: 0, correct: 0 },
  };

  let toneCorrect = 0;
  let holdDecisions = 0;
  let rejectBothDecisions = 0;
  let correctHoldDecisions = 0;
  let incorrectHoldDecisions = 0;
  let correctRejectBothDecisions = 0;
  let incorrectRejectBothDecisions = 0;
  let hlLedDeployCorrect = 0;
  let hlLedDeployTotal = 0;
  let swDisHlDeployTotal = 0;
  let swDisHlDeployWrong = 0;
  let swOverweightingSuspectCount = 0;
  let hlStrongCorrect = 0;
  let hlStrongTotal = 0;

  for (const h of history.comparisons) {
    const payload = compareCalibrationBatches(h.batchA, h.batchB, thresholds);
    const ge50Win = ge50WinnerFromStats(
      h.batchA,
      h.batchB,
      payload.statsA,
      payload.statsB,
    );
    const vw = verdictSoftWinner(
      h.batchA,
      h.batchB,
      payload.decisionA,
      payload.decisionB,
    );
    const hlDominant =
      payload.comparison.betterBatchId !== null &&
      ge50Win !== null &&
      payload.comparison.betterBatchId === ge50Win;
    const swDisagreesWithHl =
      ge50Win !== null && vw !== null && vw !== ge50Win;

    if (
      payload.comparison.betterBatchId !== null &&
      ge50Win !== null &&
      payload.comparison.betterBatchId !== ge50Win
    ) {
      swOverweightingSuspectCount++;
    }

    const decision = decideCalibrationWinner(payload, thresholds);
    const gate = buildCalibrationReleaseGate(decision, thresholds);
    const predicted = decision.decision;
    const match = predictionMatchesHindsight(predicted, h.hindsightOptimal);
    const fp = isFalsePositive(predicted, h.hindsightOptimal);
    const fn = isFalseNegative(predicted, h.hindsightOptimal);
    const cat = primaryBlockerCategory(decision);
    const g50w = decision.metricsUsed.ge50RToURateWinner;

    if (match) correctOverall++;
    if (predicted === "DEPLOY_A" && h.hindsightOptimal === "deploy_a") {
      correctDeployDecisions++;
    } else if (predicted === "DEPLOY_B" && h.hindsightOptimal === "deploy_b") {
      correctDeployDecisions++;
    } else if (isDeployPredicted(predicted)) {
      incorrectDeployDecisions++;
    }

    if (fp) {
      falsePositives++;
      const br = falsePositiveBreakdown(predicted, h.hindsightOptimal);
      fpShouldNot += br.shouldNotDeployButRecommended;
      fpWrongBatch += br.wrongBatchRecommended;
    }
    if (fn) {
      falseNegatives++;
      falseNegativeByPrimaryBlocker[cat] =
        (falseNegativeByPrimaryBlocker[cat] ?? 0) + 1;
      if (cat === "ge50_r_to_u") {
        ge50FnCount++;
        if (g50w != null) ge50FnRateSum += g50w;
      }
      if (cat === "symbol_regression") symbolFnCount++;
    }

    if (!match) {
      wrongDecisionByPrimaryBlocker[cat] =
        (wrongDecisionByPrimaryBlocker[cat] ?? 0) + 1;
    }

    const cn = confidenceNumeric(decision.confidence);
    if (match) confWhenCorrect.push(cn);
    else confWhenWrong.push(cn);

    const lvl = decision.confidence;
    if (lvl === "high") {
      byLevel.high.n++;
      if (match) byLevel.high.correct++;
    } else if (lvl === "medium") {
      byLevel.medium.n++;
      if (match) byLevel.medium.correct++;
    } else {
      byLevel.low.n++;
      if (match) byLevel.low.correct++;
    }

    if (toneCalibrationMatch(match, decision.confidence)) toneCorrect++;

    if (isDeployPredicted(predicted)) {
      if (hlDominant) {
        hlLedDeployTotal++;
        if (match) hlLedDeployCorrect++;
      }
      if (
        swDisagreesWithHl &&
        decision.winnerBatchId !== null &&
        ge50Win !== null &&
        decision.winnerBatchId === ge50Win
      ) {
        swDisHlDeployTotal++;
        if (!match) swDisHlDeployWrong++;
      }
      if (hlDominant && decision.confidence === "high") {
        hlStrongTotal++;
        if (match) hlStrongCorrect++;
      }
    }

    if (predicted === "HOLD" || predicted === "INSUFFICIENT_DATA") {
      holdDecisions++;
      if (h.hindsightOptimal === "neither") {
        correctHoldDecisions++;
      } else {
        incorrectHoldDecisions++;
      }
    }
    if (predicted === "REJECT_BOTH") {
      rejectBothDecisions++;
      if (h.hindsightOptimal === "neither") {
        correctRejectBothDecisions++;
      } else {
        incorrectRejectBothDecisions++;
      }
    }

    if (predicted === "HOLD") {
      holdPred++;
      if (h.hindsightOptimal === "neither") holdCorrect++;
    }
    if (predicted === "REJECT_BOTH") {
      rejectPred++;
      if (h.hindsightOptimal === "neither") rejectCorrect++;
    }

    rows.push({
      id: h.id,
      batchA: h.batchA,
      batchB: h.batchB,
      hindsightOptimal: h.hindsightOptimal,
      predicted,
      gateStatus: gate.gateStatus,
      gateExitCode: gate.exitCode,
      match,
      falsePositive: fp,
      falseNegative: fn,
      primaryBlockerCategory: cat,
      confidence: decision.confidence,
      ge50WinnerRate: g50w,
      symbolRiskNoteCount: decision.metricsUsed.symbolRiskNoteCount,
      hlDominant,
      swDisagreesWithHl,
    });
  }

  const n = history.comparisons.length;
  const overallAccuracy = n > 0 ? correctOverall / n : 0;

  const sliceAcc = (c: number, t: number) => (t > 0 ? c / t : 0);

  const metrics: CalibrationValidationMetrics = {
    totalComparisons: n,
    correctOverall,
    overallAccuracy,
    correctDeployDecisions,
    incorrectDeployDecisions,
    falsePositives,
    falseNegatives,
    holdAccuracy: sliceAcc(holdCorrect, holdPred),
    rejectAccuracy: sliceAcc(rejectCorrect, rejectPred),
    avgConfidenceVsAccuracy: {
      avgConfidenceWhenCorrect:
        confWhenCorrect.length > 0
          ? confWhenCorrect.reduce((a, x) => a + x, 0) /
            confWhenCorrect.length
          : 0,
      avgConfidenceWhenWrong:
        confWhenWrong.length > 0
          ? confWhenWrong.reduce((a, x) => a + x, 0) / confWhenWrong.length
          : 0,
      byLevel: {
        high: {
          n: byLevel.high.n,
          accuracy: sliceAcc(byLevel.high.correct, byLevel.high.n),
        },
        medium: {
          n: byLevel.medium.n,
          accuracy: sliceAcc(byLevel.medium.correct, byLevel.medium.n),
        },
        low: {
          n: byLevel.low.n,
          accuracy: sliceAcc(byLevel.low.correct, byLevel.low.n),
        },
      },
    },
  };

  const patterns: CalibrationValidationPatterns = {
    wrongDecisionByPrimaryBlocker,
    falseNegativeByPrimaryBlocker,
    falsePositivesBreakdown: {
      shouldNotDeployButRecommended: fpShouldNot,
      wrongBatchRecommended: fpWrongBatch,
    },
    ge50FalseNegatives: ge50FnCount,
    avgGe50WinnerRateWhenGe50FalseNegative:
      ge50FnCount > 0 ? ge50FnRateSum / ge50FnCount : null,
    symbolFalseNegatives: symbolFnCount,
  };

  const deployDecisions = correctDeployDecisions + incorrectDeployDecisions;

  const releaseGateQuality: ReleaseGateDecisionQualityMetrics = {
    totalComparisons: n,
    deployDecisions,
    holdDecisions,
    rejectBothDecisions,
    correctDeployDecisions,
    incorrectDeployDecisions,
    correctHoldDecisions,
    incorrectHoldDecisions,
    correctRejectBothDecisions,
    incorrectRejectBothDecisions,
    falsePositiveDeployRate:
      deployDecisions > 0 ? falsePositives / deployDecisions : 0,
    falseNegativeHoldRate:
      holdDecisions + rejectBothDecisions > 0
        ? falseNegatives / (holdDecisions + rejectBothDecisions)
        : 0,
    confidenceToneAccuracy: n > 0 ? toneCorrect / n : 0,
    hlLedDecisionAccuracy:
      hlLedDeployTotal > 0 ? hlLedDeployCorrect / hlLedDeployTotal : 0,
    swDisagreementOverrideMistakeRate:
      swDisHlDeployTotal > 0 ? swDisHlDeployWrong / swDisHlDeployTotal : 0,
  };

  const diagnostics = buildCalibrationValidationDiagnostics(patterns, metrics, {
    swOverweightingSuspectCount,
    hlStrongTotal,
    hlStrongCorrect,
  });

  return {
    generatedAt: new Date().toISOString(),
    profileName,
    metrics,
    patterns,
    rows,
    releaseGateQuality,
    diagnostics,
  };
}

/**
 * Aynı geçmiş kayıt üzerinde birden çok profili yan yana çalıştırır.
 */
export function replayCalibrationDecisionsByProfiles(
  history: CalibrationValidationHistory,
  profileNames: CalibrationThresholdProfileName[],
): Array<{
  profileName: CalibrationThresholdProfileName;
  report: CalibrationValidationReport;
}> {
  return profileNames.map((profileName) => ({
    profileName,
    report: replayCalibrationDecisions(history, { profile: profileName }),
  }));
}

export interface CalibrationProfileComparisonRow {
  profileName: CalibrationThresholdProfileName;
  overallAccuracy: number;
  correctOverall: number;
  totalComparisons: number;
  falsePositives: number;
  falseNegatives: number;
}

/**
 * Profiller arası doğruluk özeti (hızlı karşılaştırma).
 */
export function compareCalibrationValidationProfiles(
  history: CalibrationValidationHistory,
  profileNames: CalibrationThresholdProfileName[],
): CalibrationProfileComparisonRow[] {
  return replayCalibrationDecisionsByProfiles(history, profileNames).map(
    ({ profileName, report }) => ({
      profileName,
      overallAccuracy: report.metrics.overallAccuracy,
      correctOverall: report.metrics.correctOverall,
      totalComparisons: report.metrics.totalComparisons,
      falsePositives: report.metrics.falsePositives,
      falseNegatives: report.metrics.falseNegatives,
    }),
  );
}
