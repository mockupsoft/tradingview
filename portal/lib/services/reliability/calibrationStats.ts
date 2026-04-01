import { getDb } from "../../db";
import type {
  CalibrationBatchStats,
  CalibrationBucketStats,
  CalibrationSymbolStats,
} from "./calibrationTypes";

type Row = {
  run_id: string;
  symbol: string;
  trade_count: number;
  is_reliable_old: number | null;
  is_reliable_new: number;
  score_old: number | null;
  score_new: number;
};

function tradeBucket(
  tradeCount: number,
): "lt20" | "between20And50" | "ge50" {
  if (tradeCount < 20) return "lt20";
  if (tradeCount < 50) return "between20And50";
  return "ge50";
}

function finalizeBucket(acc: {
  n: number;
  rToU: number;
  uToR: number;
  oldReliable: number;
  oldKnown: number;
  newReliable: number;
}): CalibrationBucketStats {
  const oldReliablePct =
    acc.oldKnown > 0 ? (100 * acc.oldReliable) / acc.oldKnown : 0;
  const newReliablePct = acc.n > 0 ? (100 * acc.newReliable) / acc.n : 0;
  return {
    n: acc.n,
    rToU: acc.rToU,
    uToR: acc.uToR,
    oldReliablePct: Math.round(oldReliablePct * 100) / 100,
    newReliablePct: Math.round(newReliablePct * 100) / 100,
  };
}

type Acc = {
  n: number;
  rToU: number;
  uToR: number;
  oldReliable: number;
  oldKnown: number;
  newReliable: number;
};

function createAcc(): Acc {
  return {
    n: 0,
    rToU: 0,
    uToR: 0,
    oldReliable: 0,
    oldKnown: 0,
    newReliable: 0,
  };
}

function ingestRow(acc: Acc, row: Row): void {
  acc.n += 1;
  if (row.is_reliable_new === 1) acc.newReliable += 1;
  if (row.is_reliable_old !== null && row.is_reliable_old !== undefined) {
    acc.oldKnown += 1;
    if (row.is_reliable_old === 1) acc.oldReliable += 1;
  }
  const old0 = row.is_reliable_old === 0;
  const old1 = row.is_reliable_old === 1;
  const new0 = row.is_reliable_new === 0;
  const new1 = row.is_reliable_new === 1;
  if (old1 && new0) acc.rToU += 1;
  if (old0 && new1) acc.uToR += 1;
}

/**
 * Tek bir recompute_batch_id için telemetry satırlarından özet üretir.
 */
export function getCalibrationBatchStats(
  recomputeBatchId: string,
): CalibrationBatchStats {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT run_id, symbol, trade_count, is_reliable_old, is_reliable_new, score_old, score_new
       FROM reliability_recompute_telemetry
       WHERE recompute_batch_id = ?`,
    )
    .all(recomputeBatchId) as Row[];

  const lt = createAcc();
  const mid = createAcc();
  const hi = createAcc();
  const global = createAcc();
  const bySymbol = new Map<string, Acc>();

  let scoreDeltaSum = 0;
  let scoreDeltaN = 0;

  for (const row of rows) {
    ingestRow(global, row);

    const b = tradeBucket(row.trade_count);
    if (b === "lt20") ingestRow(lt, row);
    else if (b === "between20And50") ingestRow(mid, row);
    else ingestRow(hi, row);

    let symAcc = bySymbol.get(row.symbol);
    if (!symAcc) {
      symAcc = createAcc();
      bySymbol.set(row.symbol, symAcc);
    }
    ingestRow(symAcc, row);

    if (row.score_old !== null && row.score_old !== undefined) {
      scoreDeltaSum += row.score_new - row.score_old;
      scoreDeltaN += 1;
    }
  }

  const symbolStats: CalibrationSymbolStats[] = [...bySymbol.entries()]
    .map(([symbol, acc]) => ({
      symbol,
      ...finalizeBucket(acc),
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  const avgScoreDelta =
    scoreDeltaN > 0 ? Math.round((scoreDeltaSum / scoreDeltaN) * 100) / 100 : 0;

  return {
    batchId: recomputeBatchId,
    totalRuns: global.n,
    rToU: global.rToU,
    uToR: global.uToR,
    avgScoreDelta,
    buckets: {
      lt20: finalizeBucket(lt),
      between20And50: finalizeBucket(mid),
      ge50: finalizeBucket(hi),
    },
    symbolStats,
  };
}
