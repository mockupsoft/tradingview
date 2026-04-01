/**
 * Pine/ta-compatible helpers (Wilder/RMA where TV uses them).
 */
import type { Candle } from "../types";

export function sma(values: number[], period: number): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Wilder smoothing (RMA) — Pine ta.rma */
export function rma(values: number[], period: number): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  const alpha = 1 / period;
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = alpha * values[i] + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function ema(values: number[], period: number): number[] {
  const out: number[] = new Array(values.length).fill(NaN);
  const k = 2 / (period + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function trueRange(high: number[], low: number[], close: number[]): number[] {
  const tr: number[] = [];
  for (let i = 0; i < high.length; i++) {
    if (i === 0) {
      tr.push(high[i] - low[i]);
    } else {
      tr.push(
        Math.max(
          high[i] - low[i],
          Math.abs(high[i] - close[i - 1]),
          Math.abs(low[i] - close[i - 1]),
        ),
      );
    }
  }
  return tr;
}

/** ta.atr — RMA of TR (Pine default). */
export function atr(
  high: number[],
  low: number[],
  close: number[],
  period: number,
): number[] {
  const tr = trueRange(high, low, close);
  return rma(tr, period);
}

export function highest(arr: number[], period: number): number[] {
  const out: number[] = new Array(arr.length).fill(NaN);
  for (let i = 0; i < arr.length; i++) {
    if (i < period - 1) continue;
    let m = -Infinity;
    for (let j = 0; j < period; j++) {
      m = Math.max(m, arr[i - j]);
    }
    out[i] = m;
  }
  return out;
}

export function lowest(arr: number[], period: number): number[] {
  const out: number[] = new Array(arr.length).fill(NaN);
  for (let i = 0; i < arr.length; i++) {
    if (i < period - 1) continue;
    let m = Infinity;
    for (let j = 0; j < period; j++) {
      m = Math.min(m, arr[i - j]);
    }
    out[i] = m;
  }
  return out;
}

/** Wilder RSI — Pine ta.rsi */
export function rsi(close: number[], period: number): number[] {
  const out: number[] = new Array(close.length).fill(NaN);
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 0; i < close.length; i++) {
    if (i === 0) {
      gains.push(0);
      losses.push(0);
    } else {
      const ch = close[i] - close[i - 1];
      gains.push(Math.max(ch, 0));
      losses.push(Math.max(-ch, 0));
    }
  }
  const avgG = rma(gains, period);
  const avgL = rma(losses, period);
  for (let i = 0; i < close.length; i++) {
    if (!Number.isFinite(avgG[i]) || !Number.isFinite(avgL[i])) continue;
    const rs = avgL[i] === 0 ? 100 : avgG[i] / avgL[i];
    out[i] = 100 - 100 / (1 + rs);
  }
  return out;
}

/** [diPlus, diMinus, adx] — Pine ta.dmi(diLen, adxLen) with Wilder smoothing. */
export function dmi(
  high: number[],
  low: number[],
  close: number[],
  len: number,
): { diPlus: number[]; diMinus: number[]; adx: number[] } {
  const n = high.length;
  const plusDM: number[] = new Array(n).fill(0);
  const minusDM: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const upMove = high[i] - high[i - 1];
    const downMove = low[i - 1] - low[i];
    if (upMove > downMove && upMove > 0) plusDM[i] = upMove;
    if (downMove > upMove && downMove > 0) minusDM[i] = downMove;
  }
  const tr = trueRange(high, low, close);
  const smPlus = rma(plusDM, len);
  const smMinus = rma(minusDM, len);
  const smTr = rma(tr, len);
  const diPlus: number[] = new Array(n).fill(NaN);
  const diMinus: number[] = new Array(n).fill(NaN);
  const dx: number[] = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (smTr[i] === 0 || !Number.isFinite(smTr[i])) continue;
    diPlus[i] = (100 * smPlus[i]) / smTr[i];
    diMinus[i] = (100 * smMinus[i]) / smTr[i];
    const sum = diPlus[i] + diMinus[i];
    if (sum === 0) dx[i] = 0;
    else dx[i] = (100 * Math.abs(diPlus[i] - diMinus[i])) / sum;
  }
  const adx = rma(
    dx.map((v) => (Number.isFinite(v) ? v : 0)),
    len,
  );
  return { diPlus, diMinus, adx };
}

export function rollingHighestHigh(candles: Candle[], len: number): number[] {
  return highest(
    candles.map((c) => c.high),
    len,
  );
}

export function rollingLowestLow(candles: Candle[], len: number): number[] {
  return lowest(
    candles.map((c) => c.low),
    len,
  );
}
