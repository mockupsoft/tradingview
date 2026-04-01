/**
 * Precomputes Pine-equivalent series on 1H (and CE on HTF) for APEX v16.
 */
import {
  atr,
  dmi,
  ema,
  highest,
  lowest,
  rsi,
  sma,
} from "../../indicators/pine";
import type { Candle } from "../../types";

const H4_MS = 4 * 60 * 60 * 1000;

export interface ApexEffParams {
  ceLenEff: number;
  ceMultEff: number;
  entriesOnlyInTrend: boolean;
  useMinAdxAll: boolean;
  minAdxAll: number;
  minBarsBetweenEntries: number;
  disableBreakoutInChop: boolean;
}

export function computeEffParams(
  cfg: {
    tradingProfile: string;
    autoTFProfile: boolean;
    autoScaleCEFor1H: boolean;
    ceLen: number;
    ceMult: number;
    entriesOnlyInTrend: boolean;
    useMinAdxAll: boolean;
    minAdxAll: number;
    minBarsBetweenEntries: number;
    disableBreakoutInChop: boolean;
  },
  is1Hchart: boolean,
): ApexEffParams {
  const p1H =
    cfg.tradingProfile === "1h_strict" ||
    (cfg.tradingProfile === "custom" &&
      cfg.autoTFProfile &&
      is1Hchart);
  const p2H =
    cfg.tradingProfile === "2h_balanced" ||
    (cfg.tradingProfile === "custom" &&
      cfg.autoTFProfile &&
      !is1Hchart);
  const pCustom =
    cfg.tradingProfile === "custom" && !cfg.autoTFProfile;
  const ceLenEff =
    cfg.autoScaleCEFor1H && is1Hchart
      ? Math.min(cfg.ceLen + 1, 40)
      : cfg.ceLen;
  const ceMultEff =
    cfg.autoScaleCEFor1H && is1Hchart
      ? Math.min(cfg.ceMult + 0.25, 5)
      : cfg.ceMult;

  return {
    ceLenEff,
    ceMultEff,
    entriesOnlyInTrend: pCustom
      ? cfg.entriesOnlyInTrend
      : p1H
        ? true
        : p2H
          ? false
          : cfg.entriesOnlyInTrend,
    useMinAdxAll: pCustom
      ? cfg.useMinAdxAll
      : p1H
        ? true
        : p2H
          ? false
          : cfg.useMinAdxAll,
    minAdxAll: pCustom ? cfg.minAdxAll : p1H ? 21 : cfg.minAdxAll,
    minBarsBetweenEntries: pCustom
      ? cfg.minBarsBetweenEntries
      : p1H
        ? 7
        : p2H
          ? 4
          : cfg.minBarsBetweenEntries,
    disableBreakoutInChop: pCustom
      ? cfg.disableBreakoutInChop
      : p1H || p2H
        ? true
        : cfg.disableBreakoutInChop,
  };
}

/** Map each 1H openTime to index in h4 (candle containing t). */
export function alignH4Index(h1: Candle[], h4: Candle[]): number[] {
  const idx: number[] = [];
  for (let i = 0; i < h1.length; i++) {
    const t = h1[i].openTime;
    let j = 0;
    for (let k = 0; k < h4.length; k++) {
      if (t >= h4[k].openTime && t < h4[k].openTime + H4_MS) {
        j = k;
        break;
      }
      if (t >= h4[k].openTime) j = k;
    }
    idx.push(j);
  }
  return idx;
}

export interface CeChandelierOut {
  ceDir: number[];
  chandLong: number[];
  chandShort: number[];
  ceBuySignal: boolean[];
  ceSellSignal: boolean[];
  barsSinceCEFlip: number[];
  prevDirBars: number[];
  ceDurationOK: boolean[];
}

export function computeChandelier(
  candles: Candle[],
  ceLen: number,
  ceMult: number,
): CeChandelierOut {
  const n = candles.length;
  const high = candles.map((c) => c.high);
  const low = candles.map((c) => c.low);
  const close = candles.map((c) => c.close);
  const ceATR = atr(high, low, close, ceLen);
  const hh = highest(high, ceLen);
  const ll = lowest(low, ceLen);
  const chandLong: number[] = [];
  const chandShort: number[] = [];
  for (let i = 0; i < n; i++) {
    chandLong.push(hh[i] - ceATR[i] * ceMult);
    chandShort.push(ll[i] + ceATR[i] * ceMult);
  }
  const ceDir: number[] = new Array(n).fill(0);
  let d = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      if (close[i] > chandShort[i - 1]) d = 1;
      if (close[i] < chandLong[i - 1]) d = -1;
    }
    ceDir[i] = d;
  }
  const ceBuySignal: boolean[] = new Array(n).fill(false);
  const ceSellSignal: boolean[] = new Array(n).fill(false);
  for (let i = 1; i < n; i++) {
    ceBuySignal[i] = ceDir[i] === 1 && ceDir[i - 1] !== 1;
    ceSellSignal[i] = ceDir[i] === -1 && ceDir[i - 1] !== -1;
  }
  const barsSinceCEFlip: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (ceDir[i] !== ceDir[i - 1]) barsSinceCEFlip[i] = 0;
    else barsSinceCEFlip[i] = barsSinceCEFlip[i - 1] + 1;
  }
  const prevDirBars: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    if (ceDir[i] !== ceDir[i - 1]) prevDirBars[i] = barsSinceCEFlip[i - 1];
    else prevDirBars[i] = prevDirBars[i - 1];
  }
  const ceDurationOK: boolean[] = new Array(n).fill(true);
  return {
    ceDir,
    chandLong,
    chandShort,
    ceBuySignal,
    ceSellSignal,
    barsSinceCEFlip,
    prevDirBars,
    ceDurationOK,
  };
}

export function applyCeMinBars(
  prevDirBars: number[],
  ceMinBars: number,
  relaxEarly: boolean,
): boolean[] {
  return prevDirBars.map((pb, i) => pb >= ceMinBars || (relaxEarly && i < 50));
}

export interface Apex1hSeries {
  ce: CeChandelierOut;
  emaTrend: number[];
  emaSlope: number[];
  atrNow: number[];
  rsiVal: number[];
  diPlus: number[];
  diMinus: number[];
  adxVal: number[];
  isTrendMode: boolean[];
  isChopMode: boolean[];
  volSMA: number[];
  atrAvg: number[];
  hhBreak: number[];
  llBreak: number[];
}

export function compute1hFeatureSeries(
  candles: Candle[],
  eff: ApexEffParams,
  cfg: {
    emaLen: number;
    adxLen: number;
    adxTrendMode: number;
    adxChopMode: number;
    rsiLen: number;
    volLen: number;
    atrLen: number;
    atrFilterLen: number;
    breakoutLen: number;
    ceMinBars: number;
    relaxCeDurationEarlyBars: boolean;
  },
): Apex1hSeries {
  const high = candles.map((c) => c.high);
  const low = candles.map((c) => c.low);
  const close = candles.map((c) => c.close);
  const vol = candles.map((c) => c.volume);
  const ce = computeChandelier(
    candles,
    eff.ceLenEff,
    eff.ceMultEff,
  );
  ce.ceDurationOK = applyCeMinBars(
    ce.prevDirBars,
    cfg.ceMinBars,
    cfg.relaxCeDurationEarlyBars,
  );

  const emaTrend = ema(close, cfg.emaLen);
  const emaSlope = emaTrend.map((v, i) =>
    i === 0 ? 0 : v - emaTrend[i - 1],
  );
  const atrNow = atr(high, low, close, cfg.atrLen);
  const rsiVal = rsi(close, cfg.rsiLen);
  const { diPlus, diMinus, adx } = dmi(high, low, close, cfg.adxLen);
  const adxVal = adx;
  const n = candles.length;
  const isTrendMode: boolean[] = [];
  const isChopMode: boolean[] = [];
  for (let i = 0; i < n; i++) {
    isTrendMode.push(adxVal[i] >= cfg.adxTrendMode);
    isChopMode.push(adxVal[i] < cfg.adxChopMode);
  }
  const volSMA = sma(vol, cfg.volLen);
  const atrAvg = sma(atrNow, cfg.atrFilterLen);
  const hh = rollingHigh(high, cfg.breakoutLen);
  const ll = rollingLow(low, cfg.breakoutLen);
  const hhBreak: number[] = [];
  const llBreak: number[] = [];
  for (let i = 1; i < n; i++) {
    hhBreak.push(hh[i - 1]);
    llBreak.push(ll[i - 1]);
  }
  hhBreak.unshift(NaN);
  llBreak.unshift(NaN);

  return {
    ce,
    emaTrend,
    emaSlope,
    atrNow,
    rsiVal,
    diPlus,
    diMinus,
    adxVal,
    isTrendMode,
    isChopMode,
    volSMA,
    atrAvg,
    hhBreak,
    llBreak,
  };
}

function rollingHigh(high: number[], len: number): number[] {
  return highest(high, len);
}

function rollingLow(low: number[], len: number): number[] {
  return lowest(low, len);
}
