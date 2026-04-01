/**
 * Kalibrasyon turu (telemetry batch) için ACCEPT / REJECT / REVIEW kararı.
 * Girdi: getCalibrationBatchStats veya eşdeğer özet.
 */

import type { CalibrationBatchStats } from "./calibrationTypes";

export type TradeBucket = "lt20" | "20_50" | "ge50";

export type CalibrationVerdict = "ACCEPT" | "REJECT" | "REVIEW";

export interface SegmentDriftStats {
  runCount: number;
  rToU: number;
  uToR: number;
}

export type { CalibrationBatchStats } from "./calibrationTypes";

function batchStatsToSegments(stats: CalibrationBatchStats): {
  segmentsByTradeBucket: Record<TradeBucket, SegmentDriftStats>;
  segmentsBySymbol: Record<string, SegmentDriftStats>;
} {
  const { buckets, symbolStats } = stats;
  return {
    segmentsByTradeBucket: {
      lt20: {
        runCount: buckets.lt20.n,
        rToU: buckets.lt20.rToU,
        uToR: buckets.lt20.uToR,
      },
      "20_50": {
        runCount: buckets.between20And50.n,
        rToU: buckets.between20And50.rToU,
        uToR: buckets.between20And50.uToR,
      },
      ge50: {
        runCount: buckets.ge50.n,
        rToU: buckets.ge50.rToU,
        uToR: buckets.ge50.uToR,
      },
    },
    segmentsBySymbol: Object.fromEntries(
      symbolStats.map((s) => [
        s.symbol,
        { runCount: s.n, rToU: s.rToU, uToR: s.uToR },
      ]),
    ),
  };
}

export interface CalibrationDecision {
  verdict: CalibrationVerdict;
  /** 0–100: kurallara uyum + segment güveni */
  confidence: number;
  /** Kısa, operatör dilinde gerekçeler (TR) */
  reasons: string[];
}

// --- Üretim eşikleri (sıkı; registry ile birlikte dokümante edin) ---

/** Global: bu oranın üstü R→U → politika çok sıkılaştı sayılır */
const MAX_R_TO_U_RATE = 0.22;

/** Global: bu oranın üstü U→R → gevşeme şüphesi */
const MAX_U_TO_R_RATE = 0.28;

/** Yüksek işlem dilimi: R→U oranı (dilim içi) bu değeri geçerse kritik */
const MAX_R_TO_U_RATE_IN_HIGH_BUCKET = 0.06;

/** Yüksek dilimde mutlak R→U üst sınırı (küçük örneklerde oran gürültülü) */
const MAX_R_TO_U_ABS_IN_HIGH_BUCKET = 4;

/** Düşük işlem diliminde izin verilen üst R→U oranı (beklenen etki alanı) */
const MAX_R_TO_U_RATE_IN_LOW_BUCKET = 0.45;

/** Tek sembolde R→U / o sembol koşu sayısı üst sınırı (konsantrasyon riski) */
const MAX_R_TO_U_RATE_PER_SYMBOL = 0.35;

/** Ortalama skor düşüşü (negatif delta) şüphe eşiği */
const MIN_AVG_SCORE_DELTA_SUSPICIOUS = -12;

function safeRate(num: number, den: number): number {
  if (den <= 0) return 0;
  return num / den;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * Kalibrasyon turunu değerlendirir.
 *
 * Öncelik sırası:
 * 1) Yüksek işlem dilimi (ge50) R→U — yanlış negatif iş riski en yüksek segment
 * 2) Global R→U / U→R oranları — politika çok sıkı / gevşek mi
 * 3) Sembol konsantrasyonu — tek çiftte patlama
 * 4) Ortalama skor kayması — ek şüphe sinyali
 */
export function evaluateCalibration(
  stats: CalibrationBatchStats,
): CalibrationDecision {
  const reasons: string[] = [];
  let penalty = 0;
  const { totalRuns, rToU, uToR, avgScoreDelta } = stats;
  const { segmentsByTradeBucket, segmentsBySymbol } =
    batchStatsToSegments(stats);

  if (totalRuns <= 0) {
    return {
      verdict: "REVIEW",
      confidence: 0,
      reasons: ["Karşılaştırılabilir koşu sayısı sıfır; yeterli veri yok."],
    };
  }

  const globalRToURate = safeRate(rToU, totalRuns);
  const globalUToRRate = safeRate(uToR, totalRuns);

  const high = segmentsByTradeBucket.ge50 ?? {
    runCount: 0,
    rToU: 0,
    uToR: 0,
  };
  const mid = segmentsByTradeBucket["20_50"] ?? {
    runCount: 0,
    rToU: 0,
    uToR: 0,
  };
  const low = segmentsByTradeBucket.lt20 ?? {
    runCount: 0,
    rToU: 0,
    uToR: 0,
  };

  const highRToURate = safeRate(high.rToU, high.runCount);
  const lowRToURate = safeRate(low.rToU, low.runCount);

  // --- Kritik: yüksek işlem diliminde R→U ---
  if (high.runCount > 0) {
    if (
      high.rToU > MAX_R_TO_U_ABS_IN_HIGH_BUCKET ||
      highRToURate > MAX_R_TO_U_RATE_IN_HIGH_BUCKET
    ) {
      penalty += 45;
      reasons.push(
        `Kritik: yüksek işlem diliminde (≥50) R→U=${high.rToU} (${(highRToURate * 100).toFixed(1)}% / n=${high.runCount}). İyi koşuların susturulması riski.`,
      );
    } else if (high.rToU > 0) {
      penalty += 12;
      reasons.push(
        `Uyarı: ≥50 işlem diliminde R→U=${high.rToU} (oran ${(highRToURate * 100).toFixed(1)}%).`,
      );
    }
  }

  // --- Global sıkılık / gevşeklik ---
  if (globalRToURate > MAX_R_TO_U_RATE) {
    penalty += 35;
    reasons.push(
      `Global R→U oranı yüksek: ${(globalRToURate * 100).toFixed(1)}% (eşik ≤${MAX_R_TO_U_RATE * 100}%). Politika aşırı sıkılaşmış olabilir.`,
    );
  } else if (globalRToURate > MAX_R_TO_U_RATE * 0.7) {
    penalty += 15;
    reasons.push(
      `Global R→U oranı sınır yakını: ${(globalRToURate * 100).toFixed(1)}%.`,
    );
  }

  if (globalUToRRate > MAX_U_TO_R_RATE) {
    penalty += 30;
    reasons.push(
      `Global U→R oranı yüksek: ${(globalUToRRate * 100).toFixed(1)}% (eşik ≤${MAX_U_TO_R_RATE * 100}%). Gevşeme / FP riski.`,
    );
  } else if (globalUToRRate > MAX_U_TO_R_RATE * 0.75) {
    penalty += 12;
    reasons.push(
      `Global U→R oranı sınır yakını: ${(globalUToRRate * 100).toFixed(1)}%.`,
    );
  }

  // --- Düşük dilim: beklenen etki alanı ---
  if (low.runCount > 0 && lowRToURate > MAX_R_TO_U_RATE_IN_LOW_BUCKET) {
    penalty += 18;
    reasons.push(
      `Düşük işlem diliminde bile R→U oranı yüksek: ${(lowRToURate * 100).toFixed(1)}% (n=${low.runCount}).`,
    );
  }

  // --- Orta dilim ---
  if (mid.runCount > 0) {
    const midRate = safeRate(mid.rToU, mid.runCount);
    if (midRate > 0.2 && mid.rToU >= 3) {
      penalty += 15;
      reasons.push(
        `20–50 işlem diliminde R→U yoğun: ${mid.rToU} (${(midRate * 100).toFixed(1)}%).`,
      );
    }
  }

  // --- Sembol konsantrasyonu ---
  if (Object.keys(segmentsBySymbol).length > 0) {
    for (const [sym, seg] of Object.entries(segmentsBySymbol)) {
      if (seg.runCount < 5) continue;
      const symRate = safeRate(seg.rToU, seg.runCount);
      if (symRate > MAX_R_TO_U_RATE_PER_SYMBOL && seg.rToU >= 3) {
        penalty += 20;
        reasons.push(
          `Sembol ${sym}: R→U oranı ${(symRate * 100).toFixed(1)}% (n=${seg.runCount}) — değişiklik tek piyasada yoğunlaşıyor olabilir.`,
        );
        break;
      }
    }
  }

  // --- Ortalama skor kayması ---
  if (avgScoreDelta < MIN_AVG_SCORE_DELTA_SUSPICIOUS) {
    penalty += 10;
    reasons.push(
      `Ortalama skor farkı belirgin negatif (${avgScoreDelta.toFixed(1)}); toplu ceza artışı şüphesi.`,
    );
  }

  if (reasons.length === 0) {
    reasons.push(
      "Drift göstergeleri eşiklerin altında; yüksek dilimde kritik R→U yok.",
    );
  }

  let verdict: CalibrationVerdict;
  if (penalty >= 55) {
    verdict = "REJECT";
  } else if (penalty >= 28) {
    verdict = "REVIEW";
  } else {
    verdict = "ACCEPT";
  }

  const confidence = Math.round(
    clamp(100 - penalty - (totalRuns < 30 ? 15 : 0), 15, 100),
  );

  if (totalRuns < 30) {
    reasons.push(
      `Örneklem küçük (n=${totalRuns}); güven aralığı geniş — REVIEW önerilir.`,
    );
    if (verdict === "ACCEPT") {
      verdict = "REVIEW";
    }
  }

  return { verdict, confidence, reasons };
}

/** Örnek birim test / dokümantasyon girdisi */
export const EXAMPLE_BATCH_STATS_ACCEPT: CalibrationBatchStats = {
  batchId: "ex-accept-1",
  totalRuns: 120,
  rToU: 8,
  uToR: 5,
  avgScoreDelta: -3.2,
  buckets: {
    lt20: {
      n: 40,
      rToU: 6,
      uToR: 2,
      oldReliablePct: 55,
      newReliablePct: 50,
    },
    between20And50: {
      n: 45,
      rToU: 2,
      uToR: 2,
      oldReliablePct: 70,
      newReliablePct: 68,
    },
    ge50: {
      n: 35,
      rToU: 0,
      uToR: 1,
      oldReliablePct: 80,
      newReliablePct: 82,
    },
  },
  symbolStats: [],
};

export const EXAMPLE_BATCH_STATS_REJECT: CalibrationBatchStats = {
  batchId: "ex-reject-1",
  totalRuns: 80,
  rToU: 35,
  uToR: 4,
  avgScoreDelta: -22,
  buckets: {
    lt20: {
      n: 20,
      rToU: 10,
      uToR: 1,
      oldReliablePct: 40,
      newReliablePct: 10,
    },
    between20And50: {
      n: 25,
      rToU: 8,
      uToR: 1,
      oldReliablePct: 60,
      newReliablePct: 32,
    },
    ge50: {
      n: 35,
      rToU: 12,
      uToR: 2,
      oldReliablePct: 75,
      newReliablePct: 40,
    },
  },
  symbolStats: [
    {
      symbol: "BTCUSDT",
      n: 40,
      rToU: 18,
      uToR: 1,
      oldReliablePct: 65,
      newReliablePct: 30,
    },
    {
      symbol: "ETHUSDT",
      n: 40,
      rToU: 10,
      uToR: 2,
      oldReliablePct: 55,
      newReliablePct: 45,
    },
  ],
};

export const EXAMPLE_BATCH_STATS_REVIEW: CalibrationBatchStats = {
  batchId: "ex-review-1",
  totalRuns: 45,
  rToU: 11,
  uToR: 6,
  avgScoreDelta: -8,
  buckets: {
    lt20: {
      n: 25,
      rToU: 9,
      uToR: 3,
      oldReliablePct: 35,
      newReliablePct: 15,
    },
    between20And50: {
      n: 15,
      rToU: 2,
      uToR: 2,
      oldReliablePct: 50,
      newReliablePct: 40,
    },
    ge50: {
      n: 5,
      rToU: 0,
      uToR: 1,
      oldReliablePct: 80,
      newReliablePct: 100,
    },
  },
  symbolStats: [],
};
