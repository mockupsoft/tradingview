import type { Metrics } from "./types";

export interface RunCompareRow {
  key: string;
  label: string;
  a: string | number;
  b: string | number;
  delta?: string | number;
}

export function compareMetrics(
  a: Metrics,
  b: Metrics,
): RunCompareRow[] {
  const rows: RunCompareRow[] = [
    {
      key: "netReturnPct",
      label: "Net getiri %",
      a: +a.netReturnPct.toFixed(4),
      b: +b.netReturnPct.toFixed(4),
      delta: (b.netReturnPct - a.netReturnPct).toFixed(4),
    },
    {
      key: "totalTrades",
      label: "İşlem sayısı",
      a: a.totalTrades,
      b: b.totalTrades,
      delta: b.totalTrades - a.totalTrades,
    },
    {
      key: "winRate",
      label: "Kazanma oranı",
      a: +a.winRate.toFixed(4),
      b: +b.winRate.toFixed(4),
      delta: (b.winRate - a.winRate).toFixed(4),
    },
    {
      key: "profitFactor",
      label: "Profit factor",
      a: +a.profitFactor.toFixed(4),
      b: +b.profitFactor.toFixed(4),
      delta: (b.profitFactor - a.profitFactor).toFixed(4),
    },
    {
      key: "maxDrawdownPct",
      label: "Max DD %",
      a: +a.maxDrawdownPct.toFixed(4),
      b: +b.maxDrawdownPct.toFixed(4),
      delta: (b.maxDrawdownPct - a.maxDrawdownPct).toFixed(4),
    },
  ];
  return rows;
}
