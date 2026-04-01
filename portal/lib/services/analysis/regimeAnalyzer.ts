import { atr, dmi } from "../../indicators/pine";
import type { Candle } from "../../types";
import type { RegimeLabel, RegimeSeriesResult } from "./types";

const DEFAULT_ADX_TREND = 25;
const MEDIAN_WIN = 48;

function rollingMedianAt(values: number[], i: number, win: number): number {
  const start = Math.max(0, i - win + 1);
  const slice = values.slice(start, i + 1).filter((x) => Number.isFinite(x));
  if (slice.length === 0) return NaN;
  const s = [...slice].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
}

/**
 * Bar-by-bar regime from ADX (trend vs range) and ATR% vs rolling median (vol).
 */
export function computeRegimeLabels(
  candles: Candle[],
  opts?: {
    adxTrendThreshold?: number;
    atrLen?: number;
    adxLen?: number;
  },
): RegimeSeriesResult {
  const adxTrendThreshold = opts?.adxTrendThreshold ?? DEFAULT_ADX_TREND;
  const atrLen = opts?.atrLen ?? 14;
  const adxLen = opts?.adxLen ?? 14;
  const n = candles.length;
  const labels: RegimeLabel[] = new Array(n).fill("ranging_low_vol");

  if (n < adxLen + 5) {
    return { labels, barCount: n };
  }

  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const closes = candles.map((c) => c.close);
  const { adx } = dmi(highs, lows, closes, adxLen);
  const atrS = atr(highs, lows, closes, atrLen);
  const atrPct = closes.map((cl, i) =>
    cl > 0 && Number.isFinite(atrS[i]) ? atrS[i] / cl : NaN,
  );

  for (let i = MEDIAN_WIN; i < n; i++) {
    const med = rollingMedianAt(atrPct, i, MEDIAN_WIN);
    const ap = atrPct[i];
    const highVol = Number.isFinite(med) && med > 0 && ap > med;
    const adxv = adx[i];
    const trending =
      Number.isFinite(adxv) && adxv >= adxTrendThreshold;
    let lab: RegimeLabel;
    if (trending && highVol) lab = "trending_high_vol";
    else if (trending && !highVol) lab = "trending_low_vol";
    else if (!trending && highVol) lab = "ranging_high_vol";
    else lab = "ranging_low_vol";
    labels[i] = lab;
  }

  return { labels, barCount: n };
}
