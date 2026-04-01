/**
 * uncertainty hint validation + kalibrasyon karar doğrulaması için history.json üretir.
 *
 * Varsayılan: 50–100 benzersiz (batchA,batchB) satırı; batchA !== batchB; aynı çift tekrarı yok.
 *
 * Kullanım:
 *   npx tsx scripts/export-calibration-history.ts --out=./history.json
 *   npx tsx scripts/export-calibration-history.ts --out=./history.json --comparisons=80 --min-unique-batches=8
 *   npx tsx scripts/export-calibration-history.ts --out=./history.json --uv-preflight --min-rows=1000
 */
import fs from "node:fs";
import path from "node:path";

import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import {
  dedupeOrderedPairs,
  assertNoSelfPairs,
  warnDuplicateOrderedPairs,
  pairKeyOrdered,
} from "../lib/services/reliability/calibrationHistoryValidation";
import {
  pickPairSequence,
  type PairOrderingMode,
} from "../lib/services/reliability/calibrationExportPairOrdering";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import type { CoverageGateStatus } from "../lib/services/reliability/calibrationCoverageGate";
import { replayCalibrationHistoryRows } from "../lib/services/reliability/replayCalibrationHistoryRows";
import { preflightUncertaintyHistoryReadiness } from "../lib/services/reliability/uncertaintyHistoryPreflight";
import {
  isProductionUncertaintyPreflightSatisfied,
  OK_VS_WARNING_NOT_OPERATIONALLY_MEASURABLE,
} from "../lib/services/reliability/uncertaintyValidationProductionScope";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

const DEFAULT_COMPARISONS = 80;
const MIN_COMPARISONS = 50;
const MAX_COMPARISONS = 100;
const DEFAULT_MIN_UNIQUE_BATCHES = 8;
/** İleri pencerelerin en az bu kadarında eşzamanlı STRONG+WARNING olmalı (üretim önkoşulu). */
const MIN_ELIGIBLE_SW_RATIO = 0.02;
const MIN_ELIGIBLE_SW_ABS = 25;
/** high+low üretim önkoşulu */
const MIN_ELIGIBLE_HL_ABS = 10;
const DEFAULT_UV_H = 0;
const DEFAULT_UV_K = 25;
const DEFAULT_MIN_ROWS_PREFLIGHT = 1000;

/** Export: i-major’ı 4 çeyrekten round-robin — OW eşiğine yaklaşmak için yarıdan daha güçlü karışım. */
const EXPORT_PAIR_ORDERING: PairOrderingMode = "interleave_legacy_halves";

function parseArgs(argv: string[]): {
  out: string;
  comparisons: number;
  minUniqueBatches: number;
  uvH: number;
  uvK: number;
  uvPreflight: boolean;
  minRowsPreflight: number;
} {
  let out = "./history.json";
  let comparisons = DEFAULT_COMPARISONS;
  let minUniqueBatches = DEFAULT_MIN_UNIQUE_BATCHES;
  let uvH = DEFAULT_UV_H;
  let uvK = DEFAULT_UV_K;
  let uvPreflight = false;
  let minRowsPreflight = DEFAULT_MIN_ROWS_PREFLIGHT;
  for (const a of argv) {
    if (a.startsWith("--out=")) out = a.slice("--out=".length).trim();
    else if (a.startsWith("--comparisons=")) {
      const n = parseInt(a.slice("--comparisons=".length), 10);
      if (!Number.isNaN(n)) comparisons = n;
    } else if (a.startsWith("--min-unique-batches="))
      minUniqueBatches = Math.max(
        2,
        parseInt(a.slice("--min-unique-batches=".length), 10) ||
          DEFAULT_MIN_UNIQUE_BATCHES,
      );
    else if (a.startsWith("--uv-h="))
      uvH = parseInt(a.slice("--uv-h=".length), 10) || 0;
    else if (a.startsWith("--uv-k="))
      uvK = Math.max(1, parseInt(a.slice("--uv-k=".length), 10) || DEFAULT_UV_K);
    else if (a.startsWith("--min-rows="))
      minRowsPreflight = Math.max(
        1,
        parseInt(a.slice("--min-rows=".length), 10) || DEFAULT_MIN_ROWS_PREFLIGHT,
      );
    else if (a === "--uv-preflight") uvPreflight = true;
  }
  comparisons = Math.min(
    MAX_COMPARISONS,
    Math.max(MIN_COMPARISONS, comparisons),
  );
  return {
    out,
    comparisons,
    minUniqueBatches,
    uvH,
    uvK,
    uvPreflight,
    minRowsPreflight,
  };
}

function hindsightFromBatches(
  batchA: string,
  batchB: string,
): HindsightOptimal {
  const sa = getCalibrationBatchStats(batchA);
  const sb = getCalibrationBatchStats(batchB);
  if (sa.totalRuns === 0 && sb.totalRuns === 0) return "neither";
  if (sa.avgScoreDelta > sb.avgScoreDelta) return "deploy_a";
  if (sb.avgScoreDelta > sa.avgScoreDelta) return "deploy_b";
  return batchA.localeCompare(batchB) <= 0 ? "deploy_a" : "deploy_b";
}

type BatchMeta = { id: string; t: number; th: string };

/** Farklı threshold_snapshot_json gruplarından round-robin ile karışık batch sırası (eşik çeşitliliği). */
function orderBatchesForDiversity(rows: BatchMeta[]): string[] {
  const byTh = new Map<string, BatchMeta[]>();
  for (const r of rows) {
    const arr = byTh.get(r.th) ?? [];
    arr.push(r);
    byTh.set(r.th, arr);
  }
  for (const arr of byTh.values()) {
    arr.sort((a, b) => a.t - b.t);
  }
  const keys = [...byTh.keys()].sort();
  const out: string[] = [];
  let round = 0;
  let added = true;
  while (added) {
    added = false;
    for (const k of keys) {
      const arr = byTh.get(k)!;
      if (round < arr.length) {
        out.push(arr[round]!.id);
        added = true;
      }
    }
    round++;
  }
  return out;
}

function expandPairsForPreflight(
  pairs: Array<[string, string]>,
  targetLen: number,
): Array<[string, string]> {
  if (pairs.length === 0 || targetLen <= 0) return [];
  const out: Array<[string, string]> = [];
  for (let i = 0; i < targetLen; i++) {
    out.push(pairs[i % pairs.length]!);
  }
  return out;
}

function buildComparisonsFromPairs(
  pairs: Array<[string, string]>,
): CalibrationValidationHistory["comparisons"] {
  return pairs.map(([a, b], i) => ({
    id: `cmp-${i}`,
    batchA: a,
    batchB: b,
    hindsightOptimal: hindsightFromBatches(a, b),
  }));
}

function runLengths(s: CoverageGateStatus[], st: CoverageGateStatus): number[] {
  const lengths: number[] = [];
  let run = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === st) run++;
    else if (run > 0) {
      lengths.push(run);
      run = 0;
    }
  }
  if (run > 0) lengths.push(run);
  return lengths;
}

function summarizeRuns(lengths: number[]): {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
} {
  if (lengths.length === 0)
    return { count: 0, min: null, max: null, mean: null };
  return {
    count: lengths.length,
    min: Math.min(...lengths),
    max: Math.max(...lengths),
    mean: lengths.reduce((a, b) => a + b, 0) / lengths.length,
  };
}

function sliding25OkWarningMixture(
  s: CoverageGateStatus[],
  windowSize: number,
): { windowsWithOkAndWarning: number; totalSlidingWindows: number } {
  const W = windowSize;
  if (s.length < W) return { windowsWithOkAndWarning: 0, totalSlidingWindows: 0 };
  let mix = 0;
  const total = s.length - W + 1;
  for (let t = 0; t <= s.length - W; t++) {
    let hasOk = false,
      hasW = false;
    for (let j = t; j < t + W; j++) {
      if (s[j] === "OK") hasOk = true;
      if (s[j] === "WARNING") hasW = true;
    }
    if (hasOk && hasW) mix++;
  }
  return { windowsWithOkAndWarning: mix, totalSlidingWindows: total };
}

function main() {
  const {
    out,
    comparisons,
    minUniqueBatches,
    uvH,
    uvK,
    uvPreflight,
    minRowsPreflight,
  } = parseArgs(process.argv.slice(2));
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT recompute_batch_id AS id,
              MIN(created_at) AS t,
              MIN(threshold_snapshot_json) AS th
       FROM reliability_recompute_telemetry
       GROUP BY recompute_batch_id
       ORDER BY t ASC`,
    )
    .all() as BatchMeta[];

  const metas = rows.filter((r) => {
    const s = getCalibrationBatchStats(r.id);
    return s.totalRuns > 0;
  });

  if (metas.length < minUniqueBatches) {
    console.error(
      `ABORT: Telemetry’si dolu en az ${minUniqueBatches} farklı recompute_batch_id gerekli; şu an: ${metas.length}.`,
    );
    process.exit(1);
  }

  const batchIds = orderBatchesForDiversity(metas);

  const exportPairsRaw = pickPairSequence(EXPORT_PAIR_ORDERING, batchIds);
  const exportPairs = dedupeOrderedPairs(exportPairsRaw);

  if (exportPairs.length === 0) {
    console.error("ABORT: Üretilecek batchA !== batchB çifti yok.");
    process.exit(1);
  }

  const selected = exportPairs.slice(0, comparisons);
  if (selected.length < MIN_COMPARISONS) {
    console.error(
      `ABORT: Benzersiz çift sayısı yetersiz (${selected.length} < ${MIN_COMPARISONS}). Daha fazla batch veya daha düşük --comparisons kullanın.`,
    );
    process.exit(1);
  }

  const comparisonsOut = buildComparisonsFromPairs(selected);
  const history: CalibrationValidationHistory = { comparisons: comparisonsOut };

  try {
    assertNoSelfPairs(history.comparisons);
  } catch (e) {
    console.error(String(e));
    process.exit(1);
  }
  const dupWarn = warnDuplicateOrderedPairs(history.comparisons);

  const selfPairsInRaw = exportPairsRaw.filter(([a, b]) => a === b).length;
  const dedupedLen = dedupeOrderedPairs(exportPairsRaw).length;
  const duplicateSlotsInRaw = exportPairsRaw.length - dedupedLen;
  const pctInvalidOrDuplicatePairsRemovedFromRaw =
    exportPairsRaw.length > 0
      ? Math.round(
          ((selfPairsInRaw + duplicateSlotsInRaw) / exportPairsRaw.length) *
            1000,
        ) / 10
      : 0;

  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;

  if (uvPreflight) {
    const expanded = expandPairsForPreflight(selected, minRowsPreflight);
    const expandedHistory: CalibrationValidationHistory = {
      comparisons: buildComparisonsFromPairs(expanded),
    };
    const { rowStatus, rowConf } = replayCalibrationHistoryRows(expandedHistory, th);
    const legacyStatus = rowStatus;
    const legacyOkRuns = summarizeRuns(runLengths(legacyStatus, "OK"));
    const legacyWarnRuns = summarizeRuns(runLengths(legacyStatus, "WARNING"));
    const legacySlide = sliding25OkWarningMixture(legacyStatus, uvK);

    console.log(
      JSON.stringify(
        {
          orderingDiagnostic: {
            note: "UV preflight için çiftler döngüyle genişletildi (dosyaya yazılmaz).",
            orderingMode: EXPORT_PAIR_ORDERING,
            before_legacy: {
              runLengths: { OK: legacyOkRuns, WARNING: legacyWarnRuns },
              slidingWindows_size_uvK: {
                windowSize: uvK,
                ...legacySlide,
              },
            },
          },
        },
        null,
        2,
      ),
    );

    const pre = preflightUncertaintyHistoryReadiness(rowStatus, rowConf, {
      horizonSkip: uvH,
      windowSize: uvK,
    });

    const summary = {
      totalComparisons: comparisonsOut.length,
      uniqueBatchIds: batchIds.length,
      uniqueOrderedPairCount: exportPairs.length,
      distinctPairsUsedInExport: new Set(
        comparisonsOut.map((c) => pairKeyOrdered(c.batchA, c.batchB)),
      ).size,
      duplicatePairRowRatio: 0,
      maxIdenticalPairRepeats: 1,
      forwardWindowCount: pre.forwardWindowIndices,
      eligibleIndicesStrongVsWarning: pre.eligibleStrongWarning,
      eligibleIndicesOkVsWarning: pre.eligibleOkWarning,
      eligibleIndicesHighVsLow: pre.eligibleHighLow,
      eligibleIndicesAllThree: pre.eligibleAllThree,
      eligibleStrongWarningRatio: pre.eligibleStrongWarningRatio,
      preflightUvH: uvH,
      preflightUvK: uvK,
      okVsWarningResearchNote: OK_VS_WARNING_NOT_OPERATIONALLY_MEASURABLE,
      productionPreflightPassed: isProductionUncertaintyPreflightSatisfied(pre),
    };

    console.log(JSON.stringify({ preflight: summary }, null, 2));

    const productionOk = isProductionUncertaintyPreflightSatisfied(pre);

    if (!productionOk) {
      console.error(
        "ABORT: Üretim uncertainty önkoşulu (STRONG↔WARNING + high↔low) sağlanmıyor.",
      );
      console.error(
        `Gerekli: SW ≥${MIN_ELIGIBLE_SW_ABS} ve oran ≥${MIN_ELIGIBLE_SW_RATIO}; HL ≥${MIN_ELIGIBLE_HL_ABS}. OK↔WARNING üretim kapısı değildir.`,
      );
      console.error(
        `Mevcut: SW=${pre.eligibleStrongWarning} (oran ${pre.eligibleStrongWarningRatio?.toFixed(4) ?? "n/a"}), OW=${pre.eligibleOkWarning} (araştırma metrikleri), HL=${pre.eligibleHighLow}.`,
      );
      process.exit(1);
    }
  }

  const abs = path.resolve(out);
  fs.writeFileSync(abs, JSON.stringify(history, null, 2), "utf8");

  const uniqueKeys = new Set(
    history.comparisons.map((c) => pairKeyOrdered(c.batchA, c.batchB)),
  );

  console.log(
    JSON.stringify(
      {
        written: abs,
        ok: true,
        summary: {
          totalComparisons: history.comparisons.length,
          uniqueBatchPairs: uniqueKeys.size,
          uniqueBatchIds: batchIds.length,
          duplicateOrderedPairRows: dupWarn.duplicateCount,
          invalidSelfPairsInRawSequence: selfPairsInRaw,
          duplicateSlotsInRawSequence: duplicateSlotsInRaw,
          pctInvalidOrDuplicatePairsRemovedFromRaw,
          comparisonsTarget: comparisons,
          exportPairOrdering: EXPORT_PAIR_ORDERING,
        },
      },
      null,
      2,
    ),
  );
}

main();
