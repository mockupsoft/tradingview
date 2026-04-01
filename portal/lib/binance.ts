import type { Candle, Interval } from "./types";

const BASE = "https://api.binance.com/api/v3";

export type BinanceInterval = "1h" | "4h";

/** Binance interval string. */
export function intervalToBinance(i: Interval | BinanceInterval): string {
  if (i === "1h") return "1h";
  if (i === "4h") return "4h";
  throw new Error(`Unsupported interval: ${i}`);
}

/**
 * Fetch up to `limit` 1h candles ending at `endTimeMs` (optional).
 * All times UTC (Binance uses UTC ms).
 */
export async function fetchKlines(params: {
  symbol: string;
  interval: Interval | BinanceInterval;
  limit: number;
  endTimeMs?: number;
}): Promise<Candle[]> {
  const { symbol, interval, limit, endTimeMs } = params;
  const qs = new URLSearchParams({
    symbol: symbol.toUpperCase(),
    interval: intervalToBinance(interval),
    limit: String(Math.min(limit, 1000)),
  });
  if (endTimeMs !== undefined) {
    qs.set("endTime", String(endTimeMs));
  }
  const url = `${BASE}/klines?${qs.toString()}`;
  const res = await fetch(url, { next: { revalidate: 0 } });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Binance klines ${res.status}: ${t.slice(0, 200)}`);
  }
  const raw = (await res.json()) as unknown[];
  return raw.map((row) => {
    const r = row as [
      number,
      string,
      string,
      string,
      string,
      string,
      number,
      string,
      number,
      string,
      string,
      string,
    ];
    return {
      openTime: r[0],
      open: parseFloat(r[1]),
      high: parseFloat(r[2]),
      low: parseFloat(r[3]),
      close: parseFloat(r[4]),
      volume: parseFloat(r[5]),
      closeTime: r[6],
    } satisfies Candle;
  });
}

/** Last ~30 days of 1h bars (720h ≈ 30d). */
export async function fetchLastMonth1h(symbol: string): Promise<Candle[]> {
  return fetchKlines({ symbol, interval: "1h", limit: 720 });
}

/** ~180 4h bars (≈30d) — HTF for APEX alignment with 1H chart. */
export async function fetchLastMonth4h(symbol: string): Promise<Candle[]> {
  return fetchKlines({ symbol, interval: "4h", limit: 200 });
}
