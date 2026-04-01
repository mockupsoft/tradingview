import type { BlockedMetricKey, ReliabilityOutput } from "../../reliabilityTypes";
import {
  computeReliabilityDelta,
  type ReliabilityChangeType,
} from "./delta";

export type ThresholdSnapshot = Record<string, unknown>;

export interface ExplainReliabilityDeltaResult {
  changeType: ReliabilityChangeType;
  primaryReason: string;
  contributingFlags: string[];
  blockedMetricsChangeSummary: string;
}

const LOW_TRADE_FLAG_RE = /^BLOCK_LOW_TRADE_COUNT_(\d+)_LT_(\d+)$/;

function flagPriority(f: string): number {
  if (f.startsWith("CRITICAL_")) return 0;
  if (f === "PARITY_REQUIRED_FAIL") return 1;
  if (f.includes("PARITY")) return 2;
  if (f.startsWith("BLOCK_")) return 3;
  return 4;
}

function sortFlagsByPriority(flags: string[]): string[] {
  return [...flags].sort((a, b) => {
    const pa = flagPriority(a);
    const pb = flagPriority(b);
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });
}

function diffThresholdSnapshots(
  oldS: ThresholdSnapshot | null | undefined,
  newS: ThresholdSnapshot | null | undefined,
): string | null {
  if (!oldS || !newS) return null;
  const keys = new Set([...Object.keys(oldS), ...Object.keys(newS)]);
  const changes: string[] = [];
  for (const k of keys) {
    const a = oldS[k];
    const b = newS[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      changes.push(`${k}: ${String(a)} → ${String(b)}`);
    }
  }
  return changes.length > 0 ? changes.join("; ") : null;
}

function describeRemovedFlag(flag: string): string {
  if (flag === "CRITICAL_DATA_QUALITY") {
    return "Kritik veri kalitesi bayrağı kalktı (veri/kurallar iyileşti).";
  }
  if (flag === "PARITY_REQUIRED_FAIL") {
    return "Parity zorunluluğu artık tetiklenmiyor veya TV doğrulaması PASS; ana metrikler açılabilir.";
  }
  const low = flag.match(LOW_TRADE_FLAG_RE);
  if (low) {
    return `Düşük işlem bayrağı kalktı (işlem sayısı veya eşik güncellendi; önce ${low[1]} < ${low[2]}).`;
  }
  if (flag.startsWith("BLOCK_REGIME_CELL_LT_")) {
    return "Rejim seyrekliği bayrağı kalktı; rejim tablosu tekrar gösterilebilir.";
  }
  if (flag.startsWith("BLOCK_REJECTION_")) {
    return "Ret örneklem bayrağı kalktı; ret analizi tekrar gösterilebilir.";
  }
  if (flag === "BLOCK_METRIC_INSTABILITY_PF") {
    return "PF instabilite bayrağı kalktı; risk/tutarlılık tekrar gösterilebilir.";
  }
  return `Kaldırılan kısıt: ${flag}.`;
}

function describeFlag(flag: string): string {
  if (flag === "CRITICAL_DATA_QUALITY") {
    return "Veri kalitesi kritik; güvenilir türetilmiş metrik gösterimi kapatıldı.";
  }
  if (flag === "PARITY_REQUIRED_FAIL") {
    return "Parity zorunlu: TV doğrulaması yok veya PASS değil; ana metrikler gizlendi.";
  }
  const low = flag.match(LOW_TRADE_FLAG_RE);
  if (low) {
    const n = low[1];
    const thr = low[2];
    return `İşlem sayısı (${n}) global eşiğin altında (${thr}); özet ve türetilmiş analiz gizlendi.`;
  }
  if (flag.startsWith("BLOCK_REGIME_CELL_LT_")) {
    const thr = flag.replace("BLOCK_REGIME_CELL_LT_", "");
    return `Bir veya daha fazla rejim hücresinde işlem sayısı yetersiz (eşik ≥${thr}); rejim tablosu gizlendi.`;
  }
  if (flag.startsWith("BLOCK_REJECTION_SAMPLE_LT_")) {
    const thr = flag.replace("BLOCK_REJECTION_SAMPLE_LT_", "");
    return `Ret olay sayısı yetersiz (<${thr}); ret analizi gizlendi.`;
  }
  if (flag.startsWith("BLOCK_REJECTION_CODE_") && flag.endsWith("_LOW_N")) {
    return "Bir ret kodunda örnek çok az; ret analizi gizlendi.";
  }
  if (flag === "BLOCK_METRIC_INSTABILITY_PF") {
    return "Kâr faktörü tek işlemlere aşırı duyarlı; risk ve tutarlılık bölümleri gizlendi.";
  }
  if (flag === "BLOCK_SWEEP_HIGH_SELECTION_BIAS") {
    return "Parametre taramasında yüksek seçim yanlılığı işareti; sweep sonuçlarına tek başına güvenmeyin.";
  }
  if (flag === "BLOCK_SWEEP_ZERO_VARIANCE_GRID") {
    return "Tarama ızgarasında metrik varyansı yok; anlamlı karşılaştırma zayıf.";
  }
  return flag;
}

function pickPrimaryReason(
  changeType: ReliabilityChangeType,
  deltaAdded: string[],
  deltaRemoved: string[],
): string {
  if (changeType === "baseline") {
    return "Önceki reliability kaydı yok; bu yürütme ilk baseline.";
  }

  const degrading = sortFlagsByPriority(deltaAdded);
  const improving = sortFlagsByPriority(deltaRemoved);

  if (changeType === "R→U") {
    if (degrading.length === 0) {
      return "Güvenilirlik düştü; yeni kısıtlayıcı bayrak eklenmedi (skor/eşik kombinasyonu kontrol edin).";
    }
    return describeFlag(degrading[0]!);
  }
  if (changeType === "U→R") {
    if (improving.length === 0) {
      return "Güvenilirlik yükseldi; kaldırılan bayrak yok (skor/eşik kombinasyonu gevşedi).";
    }
    return describeRemovedFlag(improving[0]!);
  }

  if (degrading.length > 0) return describeFlag(degrading[0]!);
  if (improving.length > 0) {
    return `Bayrak kalktı: ${describeRemovedFlag(improving[0]!)}`;
  }
  return "Bayrak seti değişmedi.";
}

function buildBlockedSummary(d: {
  delta_blocked_added: BlockedMetricKey[];
  delta_blocked_removed: BlockedMetricKey[];
  oldRel: ReliabilityOutput | null | undefined;
  newRel: ReliabilityOutput;
}): string {
  const { delta_blocked_added: add, delta_blocked_removed: rem } = d;
  if (add.length === 0 && rem.length === 0) {
    return "Bloklanan metrik anahtarları değişmedi.";
  }
  const addS = [...add].sort((a, b) => a.localeCompare(b));
  const remS = [...rem].sort((a, b) => a.localeCompare(b));
  const parts: string[] = [];
  if (addS.length) {
    parts.push(`Yeni gizlenen: ${addS.join(", ")}.`);
  }
  if (remS.length) {
    parts.push(`Artık görünür: ${remS.join(", ")}.`);
  }
  if (
    d.oldRel &&
    d.oldRel.isReliable === d.newRel.isReliable &&
    (add.length > 0 || rem.length > 0)
  ) {
    parts.push("(isReliable aynı; sadece gizlenen metrik kümesi güncellendi.)");
  }
  return parts.join(" ");
}

function mergeContributingFlags(
  delta: ReturnType<typeof computeReliabilityDelta>,
): string[] {
  const combined = [...delta.delta_flags_added, ...delta.delta_flags_removed];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const f of sortFlagsByPriority(combined)) {
    if (!seen.has(f)) {
      seen.add(f);
      unique.push(f);
    }
  }
  return unique;
}

/**
 * Operatör için kısa Türkçe açıklama üretir.
 */
export function explainReliabilityDelta(
  oldRel: ReliabilityOutput | null | undefined,
  newRel: ReliabilityOutput,
  thresholdSnapshotOld?: ThresholdSnapshot | null,
  thresholdSnapshotNew?: ThresholdSnapshot | null,
): ExplainReliabilityDeltaResult {
  const delta = computeReliabilityDelta(oldRel, newRel);
  const { changeType } = delta;

  const thresholdNote = diffThresholdSnapshots(
    thresholdSnapshotOld,
    thresholdSnapshotNew,
  );

  let primaryReason = pickPrimaryReason(
    changeType,
    delta.delta_flags_added,
    delta.delta_flags_removed,
  );

  if (thresholdNote) {
    primaryReason = `${primaryReason} [Eşik/env: ${thresholdNote}]`;
  }

  if (
    changeType === "stable" &&
    oldRel &&
    oldRel.isReliable === newRel.isReliable &&
    delta.delta_flags_added.length === 0 &&
    delta.delta_flags_removed.length === 0 &&
    (delta.delta_blocked_added.length > 0 || delta.delta_blocked_removed.length > 0)
  ) {
    primaryReason =
      "Güvenilirlik durumu (isReliable) aynı; sadece gizlenen/gösterilen metrik kümesi değişti.";
  } else if (
    changeType === "stable" &&
    oldRel &&
    oldRel.isReliable === newRel.isReliable &&
    (delta.delta_flags_added.length > 0 || delta.delta_flags_removed.length > 0) &&
    delta.delta_blocked_added.length === 0 &&
    delta.delta_blocked_removed.length === 0
  ) {
    primaryReason =
      "Güvenilirlik durumu aynı; bayrak seti güncellendi (çoğunlukla skor/uyarı; metrik blokları sabit).";
  }

  const contributingFlags = mergeContributingFlags(delta);
  const blockedMetricsChangeSummary = buildBlockedSummary({
    delta_blocked_added: delta.delta_blocked_added,
    delta_blocked_removed: delta.delta_blocked_removed,
    oldRel,
    newRel,
  });

  return {
    changeType,
    primaryReason,
    contributingFlags,
    blockedMetricsChangeSummary,
  };
}

/**
 * Dokümantasyon / manuel kontrol için örnekler (çalışma zamanı doğrulaması yok).
 */
export const EXPLAIN_RELIABILITY_DELTA_EXAMPLES: ReadonlyArray<{
  title: string;
  oldRel: ReliabilityOutput | null;
  newRel: ReliabilityOutput;
  thresholdSnapshotOld?: ThresholdSnapshot | null;
  thresholdSnapshotNew?: ThresholdSnapshot | null;
  expected: ExplainReliabilityDeltaResult;
}> = [
  {
    title: "R→U — düşük işlem",
    oldRel: {
      schemaVersion: 1,
      isReliable: true,
      score: 80,
      flags: [],
      blockedMetrics: [],
    },
    newRel: {
      schemaVersion: 1,
      isReliable: false,
      score: 40,
      flags: ["BLOCK_LOW_TRADE_COUNT_12_LT_20"],
      blockedMetrics: [
        "summary",
        "distributions",
        "regimeBreakdown",
        "consistencyScore",
        "riskProfile",
        "metricsEcho",
      ],
    },
    expected: {
      changeType: "R→U",
      primaryReason:
        "İşlem sayısı (12) global eşiğin altında (20); özet ve türetilmiş analiz gizlendi.",
      contributingFlags: ["BLOCK_LOW_TRADE_COUNT_12_LT_20"],
      blockedMetricsChangeSummary:
        "Yeni gizlenen: consistencyScore, distributions, metricsEcho, regimeBreakdown, riskProfile, summary.",
    },
  },
  {
    title: "U→R — parity bayrağı kalktı",
    oldRel: {
      schemaVersion: 1,
      isReliable: false,
      score: 20,
      flags: ["PARITY_REQUIRED_FAIL"],
      blockedMetrics: ["summary", "metricsEcho"],
    },
    newRel: {
      schemaVersion: 1,
      isReliable: true,
      score: 75,
      flags: [],
      blockedMetrics: [],
    },
    expected: {
      changeType: "U→R",
      primaryReason:
        "Parity zorunluluğu artık tetiklenmiyor veya TV doğrulaması PASS; ana metrikler açılabilir.",
      contributingFlags: ["PARITY_REQUIRED_FAIL"],
      blockedMetricsChangeSummary: "Artık görünür: metricsEcho, summary.",
    },
  },
  {
    title: "stable — sadece bloklar (isReliable aynı)",
    oldRel: {
      schemaVersion: 1,
      isReliable: true,
      score: 70,
      flags: ["BLOCK_METRIC_INSTABILITY_PF"],
      blockedMetrics: ["consistencyScore", "riskProfile"],
    },
    newRel: {
      schemaVersion: 1,
      isReliable: true,
      score: 68,
      flags: ["BLOCK_METRIC_INSTABILITY_PF"],
      blockedMetrics: ["consistencyScore", "riskProfile", "regimeBreakdown"],
    },
    expected: {
      changeType: "stable",
      primaryReason:
        "Güvenilirlik durumu (isReliable) aynı; sadece gizlenen/gösterilen metrik kümesi değişti.",
      contributingFlags: [],
      blockedMetricsChangeSummary:
        "Yeni gizlenen: regimeBreakdown. (isReliable aynı; sadece gizlenen metrik kümesi güncellendi.)",
    },
  },
  {
    title: "baseline — eski yok",
    oldRel: null,
    newRel: {
      schemaVersion: 1,
      isReliable: false,
      score: 35,
      flags: ["CRITICAL_DATA_QUALITY"],
      blockedMetrics: [
        "summary",
        "distributions",
        "regimeBreakdown",
        "consistencyScore",
        "riskProfile",
        "metricsEcho",
        "rejectionAnalysis",
      ],
    },
    expected: {
      changeType: "baseline",
      primaryReason: "Önceki reliability kaydı yok; bu yürütme ilk baseline.",
      contributingFlags: ["CRITICAL_DATA_QUALITY"],
      blockedMetricsChangeSummary:
        "Yeni gizlenen: consistencyScore, distributions, metricsEcho, regimeBreakdown, rejectionAnalysis, riskProfile, summary.",
    },
  },
  {
    title: "CRITICAL öncelik + eşik diff",
    oldRel: {
      schemaVersion: 1,
      isReliable: true,
      score: 90,
      flags: [],
      blockedMetrics: [],
    },
    newRel: {
      schemaVersion: 1,
      isReliable: false,
      score: 10,
      flags: ["BLOCK_LOW_TRADE_COUNT_8_LT_30", "CRITICAL_DATA_QUALITY"],
      blockedMetrics: ["summary", "metricsEcho"],
    },
    thresholdSnapshotOld: { REL_MIN_TRADES_GLOBAL: 20 },
    thresholdSnapshotNew: { REL_MIN_TRADES_GLOBAL: 30 },
    expected: {
      changeType: "R→U",
      primaryReason:
        "Veri kalitesi kritik; güvenilir türetilmiş metrik gösterimi kapatıldı. [Eşik/env: REL_MIN_TRADES_GLOBAL: 20 → 30]",
      contributingFlags: [
        "CRITICAL_DATA_QUALITY",
        "BLOCK_LOW_TRADE_COUNT_8_LT_30",
      ],
      blockedMetricsChangeSummary: "Yeni gizlenen: metricsEcho, summary.",
    },
  },
];
