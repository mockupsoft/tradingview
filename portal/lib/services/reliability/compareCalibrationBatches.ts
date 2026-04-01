import type { CalibrationDecision } from "./calibrationDecision";
import { evaluateCalibration } from "./calibrationDecision";
import type { CalibrationBatchStats } from "./calibrationTypes";
import { getCalibrationBatchStats } from "./calibrationStats";
import type { CalibrationDecisionThresholds } from "./calibrationDecisionThresholds";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "./calibrationDecisionThresholds";

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

export interface GlobalDriftDelta {
  rToURateA: number;
  rToURateB: number;
  rToURateBMinusA: number;
  uToRRateA: number;
  uToRRateB: number;
  uToRRateBMinusA: number;
}

export interface ScoreDeltaComparison {
  avgDeltaA: number;
  avgDeltaB: number;
  diffBMinusA: number;
}

export interface CalibrationComparisonPayload {
  batchA: string;
  batchB: string;
  statsA: CalibrationBatchStats;
  statsB: CalibrationBatchStats;
  decisionA: CalibrationDecision;
  decisionB: CalibrationDecision;
  comparison: {
    betterBatchId: string | null;
    reasons: string[];
    ge50Impact: string;
    globalDriftDelta: GlobalDriftDelta;
    scoreDeltaComparison: ScoreDeltaComparison;
    symbolRiskNotes: string[];
  };
}

function verdictRank(v: CalibrationDecision["verdict"]): number {
  if (v === "ACCEPT") return 3;
  if (v === "REVIEW") return 2;
  return 1;
}

function buildGe50Impact(
  a: CalibrationBatchStats,
  b: CalibrationBatchStats,
): string {
  const gA = a.buckets.ge50;
  const gB = b.buckets.ge50;
  const rA = safeRate(gA.rToU, gA.n);
  const rB = safeRate(gB.rToU, gB.n);
  const uA = safeRate(gA.uToR, gA.n);
  const uB = safeRate(gB.uToR, gB.n);
  return (
    `A: ge50 n=${gA.n}, R→U=${gA.rToU} (${(rA * 100).toFixed(2)}%), U→R=${gA.uToR} (${(uA * 100).toFixed(2)}%). ` +
    `B: ge50 n=${gB.n}, R→U=${gB.rToU} (${(rB * 100).toFixed(2)}%), U→R=${gB.uToR} (${(uB * 100).toFixed(2)}%).`
  );
}

function buildSymbolRiskNotes(
  a: CalibrationBatchStats,
  b: CalibrationBatchStats,
  thresholds: CalibrationDecisionThresholds,
): string[] {
  const REL = thresholds;
  const notes: string[] = [];
  const bySym = new Map<
    string,
    { nA: number; uToRA: number; nB: number; uToRB: number }
  >();
  for (const s of a.symbolStats) {
    bySym.set(s.symbol, {
      nA: s.n,
      uToRA: s.uToR,
      nB: 0,
      uToRB: 0,
    });
  }
  for (const s of b.symbolStats) {
    const cur = bySym.get(s.symbol) ?? {
      nA: 0,
      uToRA: 0,
      nB: 0,
      uToRB: 0,
    };
    cur.nB = s.n;
    cur.uToRB = s.uToR;
    bySym.set(s.symbol, cur);
  }
  for (const [sym, v] of bySym) {
    const rateA = safeRate(v.uToRA, v.nA);
    const rateB = safeRate(v.uToRB, v.nB);
    if (
      v.nA >= REL.ge50MinNForBlocking &&
      v.nB >= REL.ge50MinNForBlocking &&
      Math.abs(rateB - rateA) > REL.ge50RtoUBlockRatio
    ) {
      const worse =
        rateB > rateA ? "B" : rateA > rateB ? "A" : null;
      if (worse) {
        notes.push(
          `${sym}: U→R oranı ${worse} batch’te daha yüksek (A ${(rateA * 100).toFixed(1)}% vs B ${(rateB * 100).toFixed(1)}%).`,
        );
      }
    }
  }
  return notes;
}

/**
 * İki recompute batch’ini yükler, değerlendirir ve operatör için kıyaslar.
 */
export function compareCalibrationBatches(
  batchIdA: string,
  batchIdB: string,
  thresholds: CalibrationDecisionThresholds = DEFAULT_CALIBRATION_DECISION_THRESHOLDS,
): CalibrationComparisonPayload {
  const statsA = getCalibrationBatchStats(batchIdA);
  const statsB = getCalibrationBatchStats(batchIdB);
  const decisionA = evaluateCalibration(statsA);
  const decisionB = evaluateCalibration(statsB);

  const rToURateA = safeRate(statsA.rToU, statsA.totalRuns);
  const rToURateB = safeRate(statsB.rToU, statsB.totalRuns);
  const uToRRateA = safeRate(statsA.uToR, statsA.totalRuns);
  const uToRRateB = safeRate(statsB.uToR, statsB.totalRuns);

  const globalDriftDelta: GlobalDriftDelta = {
    rToURateA,
    rToURateB,
    rToURateBMinusA: rToURateB - rToURateA,
    uToRRateA,
    uToRRateB,
    uToRRateBMinusA: uToRRateB - uToRRateA,
  };

  const scoreDeltaComparison: ScoreDeltaComparison = {
    avgDeltaA: statsA.avgScoreDelta,
    avgDeltaB: statsB.avgScoreDelta,
    diffBMinusA: statsB.avgScoreDelta - statsA.avgScoreDelta,
  };

  const ge50Impact = buildGe50Impact(statsA, statsB);
  const symbolRiskNotes = buildSymbolRiskNotes(statsA, statsB, thresholds);

  const ge50A = statsA.buckets.ge50;
  const ge50B = statsB.buckets.ge50;
  const ge50RToURateA = safeRate(ge50A.rToU, ge50A.n);
  const ge50RToURateB = safeRate(ge50B.rToU, ge50B.n);

  const reasons: string[] = [];
  let betterBatchId: string | null = null;

  const emptyA = statsA.totalRuns === 0;
  const emptyB = statsB.totalRuns === 0;
  if (emptyA && emptyB) {
    reasons.push("Her iki batch de telemetry içermiyor.");
    betterBatchId = null;
  } else if (emptyA) {
    reasons.push("Batch A boş; B tek kaynak.");
    betterBatchId = batchIdB;
  } else if (emptyB) {
    reasons.push("Batch B boş; A tek kaynak.");
    betterBatchId = batchIdA;
  } else if (
    decisionA.verdict === "REJECT" &&
    decisionB.verdict === "REJECT"
  ) {
    reasons.push(
      "Her iki değerlendirme REJECT; üretim için ikisi de kabul edilmemeli (betterBatchId=null).",
    );
    if (ge50RToURateA + 1e-9 < ge50RToURateB) {
      reasons.push(
        `Göreceli: ge50 R→U oranı A daha düşük (${(ge50RToURateA * 100).toFixed(1)}% vs ${(ge50RToURateB * 100).toFixed(1)}%).`,
      );
    } else if (ge50RToURateB + 1e-9 < ge50RToURateA) {
      reasons.push(
        `Göreceli: ge50 R→U oranı B daha düşük (${(ge50RToURateB * 100).toFixed(1)}% vs ${(ge50RToURateA * 100).toFixed(1)}%).`,
      );
    }
    if (uToRRateA + 1e-9 < uToRRateB) {
      reasons.push(
        `Göreceli: global U→R oranı A daha düşük (FP riski açısından A daha güvenli).`,
      );
    } else if (uToRRateB + 1e-9 < uToRRateA) {
      reasons.push(
        `Göreceli: global U→R oranı B daha düşük (FP riski açısından B daha güvenli).`,
      );
    }
    const strictA = rToURateA > rToURateB + 0.03;
    const strictB = rToURateB > rToURateA + 0.03;
    if (strictA && ge50RToURateA + 1e-9 < ge50RToURateB) {
      reasons.push(
        "Trade-off: A global drift’te daha sıkı (yüksek R→U oranı) fakat ge50’de B’den daha temiz — yüksek işlem segmenti öncelikli değerlendirilmeli.",
      );
    }
    if (strictB && ge50RToURateB + 1e-9 < ge50RToURateA) {
      reasons.push(
        "Trade-off: B global drift’te daha sıkı fakat ge50’de A’dan daha temiz.",
      );
    }
    betterBatchId = null;
  } else {
    const uExplosionA = uToRRateA > 0.32;
    const uExplosionB = uToRRateB > 0.32;
    if (uExplosionA && !uExplosionB) {
      reasons.push(
        `A: global U→R patlaması riski (${(uToRRateA * 100).toFixed(1)}%); B daha kontrollü.`,
      );
    }
    if (uExplosionB && !uExplosionA) {
      reasons.push(
        `B: global U→R patlaması riski (${(uToRRateB * 100).toFixed(1)}%); A daha kontrollü.`,
      );
    }

    const ge50Winner =
      ge50RToURateA + 1e-9 < ge50RToURateB
        ? batchIdA
        : ge50RToURateB + 1e-9 < ge50RToURateA
          ? batchIdB
          : null;

    const uToRWinner =
      uToRRateA + 1e-9 < uToRRateB
        ? batchIdA
        : uToRRateB + 1e-9 < uToRRateA
          ? batchIdB
          : null;

    const strictGlobalA = rToURateA > rToURateB + 0.03;
    const strictGlobalB = rToURateB > rToURateA + 0.03;
    if (strictGlobalA && ge50Winner === batchIdA && uExplosionB) {
      reasons.push(
        "A global olarak daha sıkı (yüksek global R→U oranı) ancak ge50 daha temiz; B U→R patlaması gösteriyor — ge50 güvenliği öncelikli.",
      );
    }
    if (strictGlobalB && ge50Winner === batchIdB && uExplosionA) {
      reasons.push(
        "B global olarak daha sıkı; A U→R patlaması gösteriyor — ge50 güvenliği öncelikli.",
      );
    }

    let scoreA = 0;
    let scoreB = 0;
    scoreA += verdictRank(decisionA.verdict) * 15;
    scoreB += verdictRank(decisionB.verdict) * 15;
    scoreA += decisionA.confidence * 0.2;
    scoreB += decisionB.confidence * 0.2;
    scoreA -= ge50RToURateA * 200;
    scoreB -= ge50RToURateB * 200;
    scoreA -= uToRRateA * 120;
    scoreB -= uToRRateB * 120;
    scoreA -= rToURateA * 40;
    scoreB -= rToURateB * 40;

    if (ge50Winner === batchIdA) scoreA += 25;
    if (ge50Winner === batchIdB) scoreB += 25;
    if (uToRWinner === batchIdA) scoreA += 15;
    if (uToRWinner === batchIdB) scoreB += 15;
    if (uExplosionA) scoreA -= 50;
    if (uExplosionB) scoreB -= 50;

    const diff = scoreA - scoreB;
    if (Math.abs(diff) < 8) {
      reasons.push(
        "Skorlar yakın; ge50 ve U→R oranlarını manuel inceleyin.",
      );
      if (ge50Winner) {
        betterBatchId = ge50Winner;
        reasons.push(
          `Beraberlik kırılımı: daha düşük ge50 R→U oranı (${ge50Winner === batchIdA ? "A" : "B"}).`,
        );
      } else {
        betterBatchId = diff >= 0 ? batchIdA : batchIdB;
        reasons.push("Beraberlik kırılımı: bileşik skor eşiği.");
      }
    } else {
      betterBatchId = diff > 0 ? batchIdA : batchIdB;
      reasons.push(
        `Bileşik skor: A=${scoreA.toFixed(1)}, B=${scoreB.toFixed(1)} (ge50 ve U→R ağırlıklı).`,
      );
    }
  }

  if (betterBatchId === null && reasons.length === 0) {
    reasons.push("Karşılaştırma sonucu net öncelik çıkmadı.");
  }

  return {
    batchA: batchIdA,
    batchB: batchIdB,
    statsA,
    statsB,
    decisionA,
    decisionB,
    comparison: {
      betterBatchId,
      reasons,
      ge50Impact,
      globalDriftDelta,
      scoreDeltaComparison,
      symbolRiskNotes,
    },
  };
}
