/**
 * APEX v16.1 backtest — TypeScript port of Pine logic (approximate execution vs TradingView).
 *
 * Known differences: tick rounding, partial fill ordering, trailing mechanics may differ slightly.
 */
import { ema } from "../../indicators/pine";
import type {
  ApexV16Config,
  BacktestResult,
  Candle,
  Metrics,
  RejectedSignal,
  TradeRecord,
} from "../../types";
import { RejectionCode } from "../../rejectionCodes";
import { computeChandelier, compute1hFeatureSeries, computeEffParams, alignH4Index } from "./series";
import { defaultApexV16Config } from "./config";

function uuid(): string {
  return crypto.randomUUID();
}

type OpenPos =
  | {
      side: "long";
      entryBar: number;
      entryPx: number;
      qty: number;
      origQty: number;
      sl: number;
      tp1: number;
      tp2: number;
      tier: 0 | 1 | 2;
      maxPx: number;
      entryCost: number;
    }
  | {
      side: "short";
      entryBar: number;
      entryPx: number;
      qty: number;
      origQty: number;
      sl: number;
      tp1: number;
      tp2: number;
      tier: 0 | 1 | 2;
      minPx: number;
      entryCost: number;
    };

export function runApexV16Backtest(
  candles1h: Candle[],
  candles4h: Candle[],
  cfgIn?: Partial<ApexV16Config>,
): BacktestResult {
  const cfg: ApexV16Config = { ...defaultApexV16Config(), ...cfgIn };
  const is1H = cfg.chartIs1h;
  const eff = computeEffParams(
    {
      tradingProfile: cfg.tradingProfile,
      autoTFProfile: cfg.autoTFProfile,
      autoScaleCEFor1H: cfg.autoScaleCEFor1H,
      ceLen: cfg.ceLen,
      ceMult: cfg.ceMult,
      entriesOnlyInTrend: cfg.entriesOnlyInTrend,
      useMinAdxAll: cfg.useMinAdxAll,
      minAdxAll: cfg.minAdxAll,
      minBarsBetweenEntries: cfg.minBarsBetweenEntries,
      disableBreakoutInChop: cfg.disableBreakoutInChop,
    },
    is1H,
  );

  const s1h = compute1hFeatureSeries(candles1h, eff, {
    emaLen: cfg.emaLen,
    adxLen: cfg.adxLen,
    adxTrendMode: cfg.adxTrendMode,
    adxChopMode: cfg.adxChopMode,
    rsiLen: cfg.rsiLen,
    volLen: cfg.volLen,
    atrLen: cfg.atrLen,
    atrFilterLen: cfg.atrFilterLen,
    breakoutLen: cfg.breakoutLen,
    ceMinBars: cfg.ceMinBars,
    relaxCeDurationEarlyBars: cfg.relaxCeDurationEarlyBars,
  });

  const ceH4 = computeChandelier(candles4h, eff.ceLenEff, eff.ceMultEff);
  const h4Close = candles4h.map((c) => c.close);
  const h4Ema = ema(h4Close, cfg.emaLen);
  const h4Idx = alignH4Index(candles1h, candles4h);

  const n = candles1h.length;
  const longConfirmSlope =
    cfg.symmetryPreset === "balanced_slope" ||
    cfg.symmetryPreset === "balanced_dmi";
  const shortConfirmSlope = true;
  const requirePlusDI_Long = cfg.symmetryPreset === "balanced_dmi";

  const slip = (px: number, side: "buy" | "sell") => {
    const f = cfg.slippagePct / 100;
    return side === "buy" ? px * (1 + f) : px * (1 - f);
  };
  const comm = (notional: number) => (Math.abs(notional) * cfg.commissionPct) / 100;

  const effTp1S = cfg.useSeparateShortExits ? cfg.tp1RR_S : cfg.tp1RR;
  const effTp2S = cfg.useSeparateShortExits ? cfg.tp2RR_S : cfg.tp2RR;
  const effTrailS = cfg.useSeparateShortExits ? cfg.trailMult_S : cfg.trailMult;
  const effMaxBarsS = cfg.useSeparateShortExits ? cfg.maxBars_S : cfg.maxBars;
  const effUsePLS = cfg.useSeparateShortExits ? cfg.useProfitLockS : cfg.useProfitLock;
  const effPlAtrS = cfg.useSeparateShortExits ? cfg.profitLockATR_S : cfg.profitLockATR;
  const effPlBufS = cfg.useSeparateShortExits ? cfg.profitLockBuffer_S : cfg.profitLockBuffer;

  let cash = cfg.initialEquity;
  let pos: OpenPos | null = null;
  const trades: TradeRecord[] = [];
  const rejectedSignals: RejectedSignal[] = [];
  const equityCurve: number[] = new Array(n).fill(cfg.initialEquity);

  let lastExitBar = -1;
  let lastEntryBar = -1;
  let roundTrip: {
    side: "long" | "short";
    entryBar: number;
    entryTime: number;
    entryPx: number;
    netPnl: number;
    commission: number;
    grossPnl: number;
  } | null = null;

  const pushRoundTrip = (exitBar: number, exitTime: number, exitReason: string) => {
    if (!roundTrip) return;
    trades.push({
      id: uuid(),
      side: roundTrip.side,
      entryBarIndex: roundTrip.entryBar,
      exitBarIndex: exitBar,
      entryTime: roundTrip.entryTime,
      exitTime,
      entryPrice: roundTrip.entryPx,
      exitPrice: candles1h[exitBar].close,
      qty: 0,
      grossPnl: roundTrip.grossPnl,
      commissionPaid: roundTrip.commission,
      netPnl: roundTrip.netPnl,
      exitReason,
    });
    roundTrip = null;
  };

  const equityAt = (i: number) => {
    const c = candles1h[i];
    if (!pos) return cash;
    if (pos.side === "long") {
      return cash + pos.qty * c.close;
    }
    /** Short: cash net of commission; unrealized PnL = qty*(entryPx-close). */
    return cash + pos.qty * (pos.entryPx - c.close);
  };

  const warmup = Math.max(
    cfg.emaLen + 5,
    cfg.breakoutLen + 5,
    cfg.atrFilterLen + 5,
    120,
  );

  for (let i = warmup; i < n; i++) {
    const c = candles1h[i];
    const ce = s1h.ce;
    const aboveEMA = c.close > s1h.emaTrend[i];
    const belowEMA = c.close < s1h.emaTrend[i];
    const slopeOK_L = cfg.requireEMASlope ? s1h.emaSlope[i] >= 0 : true;
    const slopeOK_S = cfg.requireEMASlope ? s1h.emaSlope[i] <= 0 : true;
    const longEMA_OK = cfg.useEMAFilter
      ? longConfirmSlope
        ? aboveEMA && slopeOK_L
        : aboveEMA
      : true;
    const shortEMA_OK = cfg.useEMAFilter
      ? shortConfirmSlope
        ? belowEMA && slopeOK_S
        : belowEMA
      : true;

    const adxVal = s1h.adxVal[i];
    const adxOK = cfg.useADX ? adxVal >= cfg.adxMinTrend : true;
    const adxFloorOK = !eff.useMinAdxAll || adxVal >= eff.minAdxAll;
    const regimeEntryOK =
      !eff.entriesOnlyInTrend || s1h.isTrendMode[i];
    const breakoutChopOK =
      !eff.disableBreakoutInChop || !s1h.isChopMode[i];

    const shortAdxOK = cfg.useShortOpt
      ? cfg.useADX
        ? adxVal >= Math.max(cfg.adxMinTrend, cfg.shortAdxMin)
        : true
      : adxOK;

    const rsiBullish =
      cfg.useRSI ? s1h.rsiVal[i] > 45 && s1h.rsiVal[i] < 85 : true;
    const rsiBearishBase =
      cfg.useRSI ? s1h.rsiVal[i] < 55 && s1h.rsiVal[i] > 15 : true;
    const rsiBearish = cfg.useShortOpt
      ? cfg.useRSI
        ? s1h.rsiVal[i] < cfg.shortRsiMax && s1h.rsiVal[i] > 15
        : true
      : rsiBearishBase;

    const activeVolMult = s1h.isTrendMode[i]
      ? cfg.volTrendMult
      : cfg.volChopMult;
    const volSpike = cfg.useVolSpike
      ? c.volume > s1h.volSMA[i] * activeVolMult
      : true;
    const breakoutVolOK =
      c.volume > s1h.volSMA[i] * cfg.breakoutVolMult;

    const activeAtrMult = s1h.isTrendMode[i]
      ? cfg.atrTrendMult
      : cfg.atrChopMult;
    const atrHighEnough = cfg.useATRFilter
      ? s1h.atrNow[i] > s1h.atrAvg[i] * activeAtrMult
      : true;

    const longDI_OK = requirePlusDI_Long
      ? s1h.diPlus[i] > s1h.diMinus[i]
      : true;
    const shortDI_OK = cfg.useShortOpt
      ? cfg.requireMinusDI
        ? s1h.diMinus[i] > s1h.diPlus[i]
        : true
      : true;

    const j = Math.min(Math.max(h4Idx[i], 0), candles4h.length - 1);
    const htfClose = candles4h[j].close;
    const htfEmaVal = h4Ema[j];
    const htfEmaBearish = htfClose < htfEmaVal;
    const htfEmaBullish = htfClose > htfEmaVal;
    const htfCEBearish = ceH4.ceDir[j] === -1;
    const htfShortRaw =
      cfg.htfShortMode === "ema_bearish" ? htfEmaBearish : htfCEBearish;
    const htfLongRaw =
      cfg.htfLongMode === "ema_bullish"
        ? htfEmaBullish
        : ceH4.ceDir[j] === 1;
    const shortHTF_OK = !cfg.useHTFShortFilter || htfShortRaw;
    const longHTF_OK = !cfg.useHTFLongFilter || htfLongRaw;
    const mtfEmaLongOK =
      !cfg.useMTFEMAAlignment || (aboveEMA && htfEmaBullish);
    const mtfEmaShortOK =
      !cfg.useMTFEMAAlignment || (belowEMA && htfEmaBearish);

    const confirmLong =
      ce.ceBuySignal[i] &&
      longEMA_OK &&
      rsiBullish &&
      volSpike &&
      atrHighEnough &&
      adxOK &&
      adxFloorOK &&
      longDI_OK &&
      ce.ceDurationOK[i];

    const confirmShort =
      ce.ceSellSignal[i] &&
      shortEMA_OK &&
      rsiBearish &&
      volSpike &&
      atrHighEnough &&
      shortAdxOK &&
      adxFloorOK &&
      shortDI_OK &&
      ce.ceDurationOK[i];

    const hhB = s1h.hhBreak[i];
    const llB = s1h.llBreak[i];
    const breakoutLongCore =
      cfg.useBreakout &&
      Number.isFinite(hhB) &&
      c.close > hhB &&
      aboveEMA &&
      slopeOK_L &&
      rsiBullish &&
      breakoutVolOK &&
      atrHighEnough &&
      adxOK &&
      adxFloorOK &&
      longDI_OK;

    const breakoutShortCore =
      cfg.useBreakout &&
      Number.isFinite(llB) &&
      c.close < llB &&
      belowEMA &&
      slopeOK_S &&
      rsiBearish &&
      breakoutVolOK &&
      atrHighEnough &&
      shortAdxOK &&
      adxFloorOK &&
      shortDI_OK;

    const breakoutLong =
      breakoutLongCore && ce.ceDir[i] === 1;
    const breakoutShort =
      breakoutShortCore && ce.ceDir[i] === -1;
    const breakoutLongGated = breakoutLong && breakoutChopOK;
    const breakoutShortGated = breakoutShort && breakoutChopOK;

    const longSignalRaw =
      regimeEntryOK && (confirmLong || breakoutLongGated);
    const shortSignalRaw =
      regimeEntryOK && (confirmShort || breakoutShortGated);

    const longSignal = longSignalRaw && longHTF_OK && mtfEmaLongOK;
    const shortSignal = shortSignalRaw && shortHTF_OK && mtfEmaShortOK;

    const slDistL = s1h.atrNow[i] * cfg.slMult;
    const slDistS = slDistL;
    const eq = equityAt(i);
    const riskAmount = (eq * cfg.riskPct) / 100;
    const rawQtyL = slDistL > 0 ? riskAmount / slDistL : 0;
    const rawQtyS = slDistS > 0 ? riskAmount / slDistS : 0;
    const maxQtyByLev =
      c.close > 0 ? (eq * cfg.leverage) / c.close : 0;
    const steppedQtyL =
      Math.floor(Math.min(rawQtyL, maxQtyByLev) / cfg.qtyStep) *
      cfg.qtyStep;
    const steppedQtyS =
      Math.floor(Math.min(rawQtyS, maxQtyByLev) / cfg.qtyStep) *
      cfg.qtyStep;
    const notionalL = steppedQtyL * c.close;
    const notionalS = steppedQtyS * c.close;
    const qtyOK_L =
      steppedQtyL >= cfg.minQty && notionalL >= cfg.minNotional;
    const qtyOK_S =
      steppedQtyS >= cfg.minQty && notionalS >= cfg.minNotional;

    const cooldownOK =
      lastExitBar < 0 || i - lastExitBar > cfg.cooldownBars;
    const minBarsBetweenOK =
      lastEntryBar < 0 ||
      i - lastEntryBar >= eff.minBarsBetweenEntries;

    const tryLong =
      longSignal &&
      qtyOK_L &&
      cooldownOK &&
      minBarsBetweenOK &&
      pos === null;
    const tryShort =
      shortSignal &&
      qtyOK_S &&
      cooldownOK &&
      minBarsBetweenOK &&
      pos === null;

    const pushRej = (
      code: string,
      reason: string,
      intendedSide: "long" | "short",
    ) => {
      rejectedSignals.push({
        barIndex: i,
        time: c.openTime,
        reason,
        code,
        intendedSide,
      });
    };

    if (!pos) {
      if (longSignalRaw) {
        if (!longHTF_OK) {
          pushRej(RejectionCode.HTF_LONG_BLOCK, "htf_long_filter", "long");
        } else if (!mtfEmaLongOK) {
          pushRej(
            RejectionCode.MTF_EMA_BLOCK_LONG,
            "mtf_ema_alignment",
            "long",
          );
        } else if (longSignal) {
          if (!qtyOK_L) {
            pushRej(RejectionCode.QTY_MIN, "qty_or_notional", "long");
          } else if (!cooldownOK) {
            pushRej(RejectionCode.COOLDOWN, "cooldown", "long");
          } else if (!minBarsBetweenOK) {
            pushRej(
              RejectionCode.MIN_BARS_BETWEEN,
              "min_bars_between_entries",
              "long",
            );
          }
        }
      }
      if (shortSignalRaw) {
        if (!shortHTF_OK) {
          pushRej(RejectionCode.HTF_SHORT_BLOCK, "htf_short_filter", "short");
        } else if (!mtfEmaShortOK) {
          pushRej(
            RejectionCode.MTF_EMA_BLOCK_SHORT,
            "mtf_ema_alignment",
            "short",
          );
        } else if (shortSignal) {
          if (!qtyOK_S) {
            pushRej(RejectionCode.QTY_MIN, "qty_or_notional", "short");
          } else if (!cooldownOK) {
            pushRej(RejectionCode.COOLDOWN, "cooldown", "short");
          } else if (!minBarsBetweenOK) {
            pushRej(
              RejectionCode.MIN_BARS_BETWEEN,
              "min_bars_between_entries",
              "short",
            );
          }
        }
      }
    }

    // Process exits first
    if (pos) {
      const atr = s1h.atrNow[i];
      if (pos.side === "long") {
        let sl = pos.sl;
        const tp1 = pos.tp1;
        const tp2 = pos.tp2;
        if (pos.tier >= 1 && cfg.useBE) {
          sl = Math.max(sl, pos.entryPx);
        }
        if (
          cfg.useProfitLock &&
          c.close - pos.entryPx >= atr * cfg.profitLockATR
        ) {
          sl = Math.max(sl, pos.entryPx + atr * cfg.profitLockBuffer);
        }
        pos.maxPx = Math.max(pos.maxPx, c.high);

        let exitReason = "";
        let closed = false;
        if (c.low <= sl && pos.qty > 0) {
          const px = slip(Math.min(sl, c.close), "sell");
          const notional = px * pos.qty;
          const co = comm(notional);
          const pnl = notional - co - pos.qty * pos.entryPx;
          cash += notional - co;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += notional - pos.qty * pos.entryPx;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "sl";
        } else if (pos.tier === 0 && pos.qty > 0 && c.high >= tp1) {
          const q1 = (pos.origQty * cfg.tp1Pct) / 100;
          const px = slip(tp1, "sell");
          const n = px * q1;
          const co = comm(n);
          cash += n - co;
          const pnl = n - co - q1 * pos.entryPx;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += n - q1 * pos.entryPx;
          }
          pos.qty -= q1;
          pos.tier = 1;
          if (cfg.useBE) sl = Math.max(sl, pos.entryPx);
        } else if (pos.tier === 1 && pos.qty > 0 && c.high >= tp2) {
          const q2 = (pos.origQty * cfg.tp2Pct) / 100;
          const px = slip(tp2, "sell");
          const n = px * q2;
          const co = comm(n);
          cash += n - co;
          const pnl = n - co - q2 * pos.entryPx;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += n - q2 * pos.entryPx;
          }
          pos.qty -= q2;
          pos.tier = 2;
        } else if (
          pos.tier >= 2 &&
          cfg.useTrail &&
          pos.qty > 0
        ) {
          const trailStop =
            pos.maxPx - atr * cfg.trailMult;
          if (c.low <= trailStop) {
            const px = slip(trailStop, "sell");
            const notional = px * pos.qty;
            const co = comm(notional);
            const pnl = notional - co - pos.qty * pos.entryPx;
            cash += notional - co;
            if (roundTrip) {
              roundTrip.netPnl += pnl;
              roundTrip.commission += co;
              roundTrip.grossPnl += notional - pos.qty * pos.entryPx;
            }
            pos.qty = 0;
            closed = true;
            exitReason = "trail";
          }
        }

        if (
          !closed &&
          pos.qty <= cfg.minQty * 0.5 &&
          pos.tier >= 2 &&
          !cfg.useTrail
        ) {
          const px = slip(c.close, "sell");
          const notional = px * pos.qty;
          const co = comm(notional);
          cash += notional - co;
          if (roundTrip && pos.qty > 0) {
            const pnl = notional - co - pos.qty * pos.entryPx;
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += notional - pos.qty * pos.entryPx;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "tp2_rest";
        }

        if (
          !closed &&
          cfg.useTimeExit &&
          i - pos.entryBar >= cfg.maxBars &&
          c.close <= pos.entryPx
        ) {
          const px = slip(c.close, "sell");
          const notional = px * pos.qty;
          const co = comm(notional);
          cash += notional - co;
          if (roundTrip && pos.qty > 0) {
            const pnl = notional - co - pos.qty * pos.entryPx;
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += notional - pos.qty * pos.entryPx;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "time_exit";
        }

        if (!closed && ce.ceDir[i] === -1 && pos.qty > 0) {
          const px = slip(c.close, "sell");
          const notional = px * pos.qty;
          const co = comm(notional);
          cash += notional - co;
          if (roundTrip) {
            const pnl = notional - co - pos.qty * pos.entryPx;
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += notional - pos.qty * pos.entryPx;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "ce_exit";
        }

        if (pos.qty <= cfg.minQty * 0.5) {
          pushRoundTrip(i, c.openTime, exitReason || "flat");
          pos = null;
          lastExitBar = i;
        }
      } else {
        // short — mirror
        let sl = pos.sl;
        if (pos.tier >= 1 && cfg.useBE) {
          sl = Math.min(sl, pos.entryPx);
        }
        if (
          effUsePLS &&
          pos.entryPx - c.close >= atr * effPlAtrS
        ) {
          sl = Math.min(sl, pos.entryPx - atr * effPlBufS);
        }
        pos.minPx = Math.min(pos.minPx, c.low);

        let exitReason = "";
        let closed = false;
        if (c.high >= sl && pos.qty > 0) {
          const px = slip(Math.max(sl, c.close), "buy");
          const notional = px * pos.qty;
          const co = comm(notional);
          const pnl = pos.qty * pos.entryPx - notional - co;
          cash += pnl;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += pos.qty * pos.entryPx - notional;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "sl";
        } else if (pos.tier === 0 && pos.qty > 0 && c.low <= pos.tp1) {
          const q1 = (pos.origQty * cfg.tp1Pct) / 100;
          const px = slip(pos.tp1, "buy");
          const n = px * q1;
          const co = comm(n);
          const pnl = q1 * pos.entryPx - n - co;
          cash += pnl;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += q1 * pos.entryPx - n;
          }
          pos.qty -= q1;
          pos.tier = 1;
        } else if (pos.tier === 1 && pos.qty > 0 && c.low <= pos.tp2) {
          const q2 = (pos.origQty * cfg.tp2Pct) / 100;
          const px = slip(pos.tp2, "buy");
          const n = px * q2;
          const co = comm(n);
          const pnl = q2 * pos.entryPx - n - co;
          cash += pnl;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += q2 * pos.entryPx - n;
          }
          pos.qty -= q2;
          pos.tier = 2;
        } else if (pos.tier >= 2 && cfg.useTrail && pos.qty > 0) {
          const trailStop = pos.minPx + atr * effTrailS;
          if (c.high >= trailStop) {
            const px = slip(trailStop, "buy");
            const notional = px * pos.qty;
            const co = comm(notional);
            const pnl = pos.qty * pos.entryPx - notional - co;
            cash += pnl;
            if (roundTrip) {
              roundTrip.netPnl += pnl;
              roundTrip.commission += co;
              roundTrip.grossPnl += pos.qty * pos.entryPx - notional;
            }
            pos.qty = 0;
            closed = true;
            exitReason = "trail";
          }
        }

        if (
          !closed &&
          cfg.useTimeExit &&
          i - pos.entryBar >= effMaxBarsS &&
          c.close >= pos.entryPx
        ) {
          const px = slip(c.close, "buy");
          const notional = px * pos.qty;
          const co = comm(notional);
          const pnl = pos.qty * pos.entryPx - notional - co;
          cash += pnl;
          if (roundTrip && pos.qty > 0) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += pos.qty * pos.entryPx - notional;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "time_exit";
        }

        if (!closed && ce.ceDir[i] === 1 && pos.qty > 0) {
          const px = slip(c.close, "buy");
          const notional = px * pos.qty;
          const co = comm(notional);
          const pnl = pos.qty * pos.entryPx - notional - co;
          cash += pnl;
          if (roundTrip) {
            roundTrip.netPnl += pnl;
            roundTrip.commission += co;
            roundTrip.grossPnl += pos.qty * pos.entryPx - notional;
          }
          pos.qty = 0;
          closed = true;
          exitReason = "ce_exit";
        }

        if (pos.qty <= cfg.minQty * 0.5) {
          pushRoundTrip(i, c.openTime, exitReason || "flat");
          pos = null;
          lastExitBar = i;
        }
      }
    }

    // Entries (flat only — Pine flip same bar omitted for stability)
    if (!pos && tryLong) {
      const entryPx = slip(c.close, "buy");
      const q = steppedQtyL;
      const slDist = s1h.atrNow[i] * cfg.slMult;
      const notional = entryPx * q;
      const co = comm(notional);
      if (notional + co <= cash + 1e-6) {
        cash -= notional + co;
        pos = {
          side: "long",
          entryBar: i,
          entryPx,
          qty: q,
          origQty: q,
          sl: entryPx - slDist,
          tp1: entryPx + slDist * cfg.tp1RR,
          tp2: entryPx + slDist * cfg.tp2RR,
          tier: 0,
          maxPx: c.high,
          entryCost: co,
        };
        roundTrip = {
          side: "long",
          entryBar: i,
          entryTime: c.openTime,
          entryPx,
          netPnl: -co,
          commission: co,
          grossPnl: 0,
        };
        lastEntryBar = i;
      } else {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "insufficient_cash_long",
          code: RejectionCode.INSUFFICIENT_CASH_LONG,
          intendedSide: "long",
        });
      }
    } else if (!pos && tryShort) {
      const entryPx = slip(c.close, "sell");
      const q = steppedQtyS;
      const slDist = s1h.atrNow[i] * cfg.slMult;
      const notional = entryPx * q;
      const co = comm(notional);
      if (co <= cash + 1e-6) {
        cash -= co;
        pos = {
          side: "short",
          entryBar: i,
          entryPx,
          qty: q,
          origQty: q,
          sl: entryPx + slDist,
          tp1: entryPx - slDist * effTp1S,
          tp2: entryPx - slDist * effTp2S,
          tier: 0,
          minPx: c.low,
          entryCost: co,
        };
        roundTrip = {
          side: "short",
          entryBar: i,
          entryTime: c.openTime,
          entryPx,
          netPnl: -co,
          commission: co,
          grossPnl: 0,
        };
        lastEntryBar = i;
      } else {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "insufficient_cash_short",
          code: RejectionCode.INSUFFICIENT_CASH_SHORT,
          intendedSide: "short",
        });
      }
    }

    equityCurve[i] = equityAt(i);
  }

  const metrics = finalizeMetrics(cfg.initialEquity, equityCurve, trades);
  return { metrics, trades, rejectedSignals, equityCurve };
}

function finalizeMetrics(
  initial: number,
  equityCurve: number[],
  trades: TradeRecord[],
): Metrics {
  const final = equityCurve[equityCurve.length - 1] ?? initial;
  const netReturnPct = ((final - initial) / initial) * 100;

  let peak = initial;
  let maxDd = 0;
  for (const e of equityCurve) {
    if (e > peak) peak = e;
    const dd = peak > 0 ? ((peak - e) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl < 0);
  const grossProfit = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const profitFactor =
    grossLoss === 0 ? (grossProfit > 0 ? 99 : 0) : grossProfit / grossLoss;

  const totalTrades = trades.length;
  const winRate = totalTrades === 0 ? 0 : wins.length / totalTrades;

  const avgWin = wins.length === 0 ? 0 : grossProfit / wins.length;
  const avgLoss = losses.length === 0 ? 0 : grossLoss / losses.length;

  const avgHoldBars =
    totalTrades === 0
      ? 0
      : trades.reduce((s, t) => s + (t.exitBarIndex - t.entryBarIndex), 0) /
        totalTrades;

  return {
    netReturnPct,
    totalTrades,
    winRate,
    profitFactor,
    maxDrawdownPct: maxDd,
    avgWin,
    avgLoss,
    avgHoldBars,
    grossProfit,
    grossLoss,
  };
}
