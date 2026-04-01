import type { Candle, Metrics, TradeRecord } from "../../types";
import {
  ANALYSIS_SCHEMA_VERSION,
  type RegimeLabel,
  type RunAnalysisResult,
} from "./types";
import { computeRegimeLabels } from "./regimeAnalyzer";

const EPS = 1e-9;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.floor(p * (sorted.length - 1)),
  );
  return sorted[idx] ?? 0;
}

function emptyRegimeBreakdown(): NonNullable<RunAnalysisResult["regimeBreakdown"]> {
  return {
    trending_high_vol: { trades: 0, netPnl: 0, winRate: 0 },
    trending_low_vol: { trades: 0, netPnl: 0, winRate: 0 },
    ranging_high_vol: { trades: 0, netPnl: 0, winRate: 0 },
    ranging_low_vol: { trades: 0, netPnl: 0, winRate: 0 },
  };
}

function drawdownClusters(equity: number[]): {
  count: number;
  avgDepthPct: number;
  maxDepthPct: number;
  avgDurationBars: number;
} {
  if (equity.length === 0) {
    return { count: 0, avgDepthPct: 0, maxDepthPct: 0, avgDurationBars: 0 };
  }
  let peak = equity[0] ?? 0;
  const clusters: { depthPct: number; len: number }[] = [];
  let ddStart = -1;
  let trough = peak;
  let troughIdx = 0;

  for (let i = 0; i < equity.length; i++) {
    const e = equity[i] ?? 0;
    if (e >= peak) {
      if (ddStart >= 0 && peak > 0) {
        const depth = ((peak - trough) / peak) * 100;
        clusters.push({ depthPct: depth, len: troughIdx - ddStart + 1 });
      }
      peak = e;
      ddStart = -1;
      trough = e;
      troughIdx = i;
    } else {
      if (ddStart < 0) ddStart = i;
      if (e < trough) {
        trough = e;
        troughIdx = i;
      }
    }
  }
  if (ddStart >= 0 && peak > 0) {
    const depth = ((peak - trough) / peak) * 100;
    clusters.push({ depthPct: depth, len: troughIdx - ddStart + 1 });
  }

  if (clusters.length === 0) {
    return { count: 0, avgDepthPct: 0, maxDepthPct: 0, avgDurationBars: 0 };
  }
  const maxDepthPct = Math.max(...clusters.map((c) => c.depthPct));
  const avgDepthPct =
    clusters.reduce((s, c) => s + c.depthPct, 0) / clusters.length;
  const avgDurationBars =
    clusters.reduce((s, c) => s + c.len, 0) / clusters.length;
  return {
    count: clusters.length,
    avgDepthPct,
    maxDepthPct,
    avgDurationBars,
  };
}

export function analyzeRun(input: {
  metrics: Metrics;
  trades: TradeRecord[];
  equityCurve: number[];
  candles1h?: Candle[];
  regimeLabels?: RegimeLabel[];
}): RunAnalysisResult {
  const { metrics, trades, equityCurve } = input;
  let regimeLabels = input.regimeLabels;
  if (!regimeLabels && input.candles1h?.length) {
    regimeLabels = computeRegimeLabels(input.candles1h).labels;
  }

  const longT = trades.filter((t) => t.side === "long");
  const shortT = trades.filter((t) => t.side === "short");
  const sumPnl = (ts: TradeRecord[]) => ts.reduce((s, t) => s + t.netPnl, 0);
  const winRate = (ts: TradeRecord[]) =>
    ts.length === 0
      ? 0
      : ts.filter((t) => t.netPnl > 0).length / ts.length;
  const avgBars = (ts: TradeRecord[]) =>
    ts.length === 0
      ? 0
      : ts.reduce((s, t) => s + (t.exitBarIndex - t.entryBarIndex), 0) /
        ts.length;

  const durations = trades.map((t) => t.exitBarIndex - t.entryBarIndex);
  const durSorted = [...durations].sort((a, b) => a - b);
  const buckets = [
    { label: "<-2%", count: 0 },
    { label: "-2%–0", count: 0 },
    { label: "0–2%", count: 0 },
    { label: ">2%", count: 0 },
  ];
  for (const t of trades) {
    const p = t.netPnl;
    const eq = equityCurve[t.entryBarIndex] ?? 1;
    const pct = eq > 0 ? (p / eq) * 100 : 0;
    if (pct < -2) buckets[0].count++;
    else if (pct < 0) buckets[1].count++;
    else if (pct < 2) buckets[2].count++;
    else buckets[3].count++;
  }

  const regimeBreakdown = emptyRegimeBreakdown();
  if (regimeLabels && regimeLabels.length > 0) {
    for (const k of Object.keys(regimeBreakdown) as RegimeLabel[]) {
      const subset = trades.filter((t) => {
        const lab = regimeLabels![t.entryBarIndex];
        return lab === k;
      });
      if (subset.length === 0) continue;
      regimeBreakdown[k] = {
        trades: subset.length,
        netPnl: sumPnl(subset),
        winRate: winRate(subset),
      };
    }
  }

  const pnls = trades.map((t) => t.netPnl);
  const mean =
    pnls.length > 0 ? pnls.reduce((a, b) => a + b, 0) / pnls.length : 0;
  const variance =
    pnls.length > 1
      ? pnls.reduce((s, p) => s + (p - mean) ** 2, 0) / (pnls.length - 1)
      : 0;
  const std = Math.sqrt(variance);
  const consistencyScore =
    pnls.length < 2
      ? 1
      : Math.max(
          0,
          Math.min(1, 1 - std / (Math.abs(mean) + EPS)),
        );

  const sortedTrades = [...trades].sort((a, b) => b.netPnl - a.netPnl);
  const bestTrades = sortedTrades.slice(0, 5).map((t) => ({
    netPnl: t.netPnl,
    side: t.side,
    entryBarIndex: t.entryBarIndex,
    exitBarIndex: t.exitBarIndex,
  }));
  const worstTrades = sortedTrades
    .slice(-5)
    .reverse()
    .map((t) => ({
      netPnl: t.netPnl,
      side: t.side,
      entryBarIndex: t.entryBarIndex,
      exitBarIndex: t.exitBarIndex,
    }));

  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    summary: {
      long: {
        trades: longT.length,
        netPnl: sumPnl(longT),
        winRate: winRate(longT),
        avgBars: avgBars(longT),
      },
      short: {
        trades: shortT.length,
        netPnl: sumPnl(shortT),
        winRate: winRate(shortT),
        avgBars: avgBars(shortT),
      },
      totalTrades: trades.length,
      netPnl: sumPnl(trades),
    },
    distributions: {
      tradeDurationBars: {
        min: durSorted.length ? durSorted[0] : 0,
        max: durSorted.length ? durSorted[durSorted.length - 1] : 0,
        mean:
          durations.length > 0
            ? durations.reduce((a, b) => a + b, 0) / durations.length
            : 0,
        p50: percentile(durSorted, 0.5),
        p90: percentile(durSorted, 0.9),
      },
      netPnlBuckets: buckets,
      winLoss: {
        wins: trades.filter((t) => t.netPnl > 0).length,
        losses: trades.filter((t) => t.netPnl < 0).length,
        breakeven: trades.filter((t) => t.netPnl === 0).length,
      },
    },
    regimeBreakdown,
    riskProfile: {
      drawdownClusters: drawdownClusters(equityCurve),
      bestTrades,
      worstTrades,
    },
    consistencyScore,
    metricsEcho: metrics,
  };
}
