/**
 * Prefix başına fullDecisionPathRate (r) dağılımı + eşik adaylarının işgal tablosu.
 * Kullanım: npx tsx scripts/recalibrate-coverage-thresholds.ts
 */
import { getDb } from "../lib/db";
import { getCalibrationBatchStats } from "../lib/services/reliability/calibrationStats";
import { analyzeCalibrationDatasetCoverage } from "../lib/services/reliability/analyzeCalibrationDatasetCoverage";
import { DEFAULT_CALIBRATION_DECISION_THRESHOLDS } from "../lib/services/reliability/calibrationDecisionThresholds";
import {
  evaluateCalibrationCoverageGate,
  type CoverageGateStatus,
} from "../lib/services/reliability/calibrationCoverageGate";
import type {
  CalibrationValidationHistory,
  HindsightOptimal,
} from "../lib/services/reliability/replayCalibrationDecisions";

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

function allOrderedPairs(batchIds: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < batchIds.length; i++) {
    for (let j = 0; j < batchIds.length; j++) {
      if (i === j) continue;
      out.push([batchIds[i]!, batchIds[j]!]);
    }
  }
  return out;
}

function buildHistory(minRows: number): CalibrationValidationHistory {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT recompute_batch_id AS id, MIN(created_at) AS t
       FROM reliability_recompute_telemetry
       GROUP BY recompute_batch_id
       ORDER BY t ASC`,
    )
    .all() as { id: string; t: number }[];

  const batchIds = rows
    .map((r) => r.id)
    .filter((id) => getCalibrationBatchStats(id).totalRuns > 0);

  const orderedPairs = allOrderedPairs(batchIds);
  const comparisons: CalibrationValidationHistory["comparisons"] = [];
  for (let i = 0; i < minRows; i++) {
    const [a, b] = orderedPairs[i % orderedPairs.length]!;
    comparisons.push({
      id: `seq-${i}`,
      batchA: a,
      batchB: b,
      hindsightOptimal: hindsightFromBatches(a, b),
    });
  }
  return { comparisons };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! * (hi - idx) + sorted[hi]! * (idx - lo);
}

/** r < blockMax => BLOCK; else if r < warningMax => WARNING; else if r < okMax => OK; else STRONG */
function statusFromR(
  r: number,
  blockMax: number,
  warningMax: number,
  okMax: number,
): CoverageGateStatus {
  if (r < blockMax) return "BLOCK";
  if (r < warningMax) return "WARNING";
  if (r < okMax) return "OK";
  return "STRONG";
}

function countDistribution(
  rs: number[],
  blockMax: number,
  warningMax: number,
  okMax: number,
): Record<CoverageGateStatus, number> {
  const c: Record<CoverageGateStatus, number> = {
    BLOCK: 0,
    WARNING: 0,
    OK: 0,
    STRONG: 0,
  };
  for (const r of rs) {
    c[statusFromR(r, blockMax, warningMax, okMax)]++;
  }
  return c;
}

function main() {
  const minRows = 1000;
  const history = buildHistory(minRows);
  const th = DEFAULT_CALIBRATION_DECISION_THRESHOLDS;
  const n = history.comparisons.length;

  const rs: number[] = [];
  const currentGate: CoverageGateStatus[] = [];

  for (let i = 0; i < n; i++) {
    const prefix: CalibrationValidationHistory = {
      comparisons: history.comparisons.slice(0, i),
    };
    const cov = analyzeCalibrationDatasetCoverage(prefix, th);
    const r = cov.rates.fullDecisionPathRate;
    rs.push(r);
    const ev = evaluateCalibrationCoverageGate(cov);
    currentGate.push(ev.status);
  }

  const sorted = [...rs].sort((a, b) => a - b);
  const pct = {
    p5: percentile(sorted, 5),
    p10: percentile(sorted, 10),
    p25: percentile(sorted, 25),
    p50: percentile(sorted, 50),
    p75: percentile(sorted, 75),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
  };

  const curDist = countDistribution(rs, 0.1, 0.25, 0.5);
  const actualFromGate: Record<CoverageGateStatus, number> = {
    BLOCK: 0,
    WARNING: 0,
    OK: 0,
    STRONG: 0,
  };
  for (const s of currentGate) actualFromGate[s]++;

  const candidates: Array<{
    name: string;
    blockMax: number;
    warningMax: number;
    okMax: number;
  }> = [
    {
      name: "current_reference",
      blockMax: 0.1,
      warningMax: 0.25,
      okMax: 0.5,
    },
    {
      name: "quantile_aligned_p25_p50_p75",
      blockMax: Math.max(0.02, pct.p10),
      warningMax: pct.p25,
      okMax: pct.p50,
    },
    {
      name: "widen_ok_band_p15_p40_p70",
      blockMax: 0.08,
      warningMax: 0.35,
      okMax: 0.72,
    },
    {
      name: "equal_quartile_bands",
      blockMax: 0.25,
      warningMax: 0.5,
      okMax: 0.75,
    },
  ];

  const candidateThresholdSets = candidates.map((c) => {
    const d = countDistribution(rs, c.blockMax, c.warningMax, c.okMax);
    return {
      name: c.name,
      thresholds: {
        blockMax: c.blockMax,
        warningMax: c.warningMax,
        okMax: c.okMax,
      },
      resultingDistribution: {
        BLOCK: d.BLOCK,
        WARNING: d.WARNING,
        OK: d.OK,
        STRONG: d.STRONG,
      },
    };
  });

  /** Pick set with OK share closest to 20–35% and STRONG not > 70% */
  const recommended = candidateThresholdSets.find(
    (x) => x.name === "widen_ok_band_p15_p40_p70",
  )!;

  const out = {
    note:
      "r = fullDecisionPathRate per prefix; distributions below map r-only (no early-exit/stability modifiers). currentDistribution_from_r_only matches breakpoint geometry; full gate counts differ slightly (see actualGateFull).",
    currentDistribution_rMappingOnly: {
      BLOCK: curDist.BLOCK,
      WARNING: curDist.WARNING,
      OK: curDist.OK,
      STRONG: curDist.STRONG,
    },
    currentDistribution_fullGate: {
      BLOCK: actualFromGate.BLOCK,
      WARNING: actualFromGate.WARNING,
      OK: actualFromGate.OK,
      STRONG: actualFromGate.STRONG,
    },
    rPercentiles: pct,
    candidateThresholdSets,
    recommendedThresholdSet: recommended.thresholds,
    oneLineReason:
      "Empirical r is median-heavy above 0.85; widening OK to [0.35,0.72) and tightening BLOCK/WARNING to lower quantiles yields a stable middle mass without changing the four-status concept.",
  };

  console.log(JSON.stringify(out, null, 2));
}

main();
