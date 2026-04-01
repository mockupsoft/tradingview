import { RejectionCode } from "../rejectionCodes";
import { atrSeries, emaSeries } from "../indicators";
import type {
  BacktestResult,
  Candle,
  Metrics,
  RejectedSignal,
  SimpleEmaConfig,
  TradeRecord,
} from "../types";

function uuid(): string {
  return crypto.randomUUID();
}

/**
 * Bar-close fills, single position, long + optional short.
 * Commission % on each fill notional. Slippage % worsens price against you.
 */
export function runSimpleEmaBacktest(
  candles: Candle[],
  cfg: SimpleEmaConfig,
): BacktestResult {
  const closes = candles.map((c) => c.close);
  const fastEma = emaSeries(closes, cfg.fast);
  const slowEma = emaSeries(closes, cfg.slow);
  const atr = atrSeries(candles, cfg.atrPeriod);

  const warmup = Math.max(cfg.slow, cfg.atrPeriod, cfg.fast) + 2;

  const trades: TradeRecord[] = [];
  const rejectedSignals: RejectedSignal[] = [];
  const equityCurve: number[] = new Array(candles.length).fill(cfg.initialEquity);

  let cash = cfg.initialEquity;
  let pos: {
    side: "long" | "short";
    entryBar: number;
    entryPrice: number;
    qty: number;
    stopPrice: number;
    entryCommission: number;
  } | null = null;

  const slip = (price: number, side: "buy" | "sell") => {
    const f = cfg.slippagePct / 100;
    return side === "buy" ? price * (1 + f) : price * (1 - f);
  };

  const comm = (notional: number) => (Math.abs(notional) * cfg.commissionPct) / 100;

  const markEquity = (i: number, c: Candle) => {
    if (!pos) {
      equityCurve[i] = cash;
      return cash;
    }
    if (pos.side === "long") {
      const eq = cash + pos.qty * c.close;
      equityCurve[i] = eq;
      return eq;
    }
    const eq = cash + pos.qty * (pos.entryPrice - c.close);
    equityCurve[i] = eq;
    return eq;
  };

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i < warmup) {
      markEquity(i, c);
      continue;
    }

    const fe = fastEma[i];
    const se = slowEma[i];
    const fe1 = fastEma[i - 1];
    const se1 = slowEma[i - 1];
    const a = atr[i];
    if (!Number.isFinite(fe) || !Number.isFinite(se) || !Number.isFinite(a)) {
      markEquity(i, c);
      continue;
    }

    markEquity(i, c);

    const crossUp = fe > se && fe1 <= se1;
    const crossDown = fe < se && fe1 >= se1;

    // Intrabar stop
    if (pos?.side === "long" && c.low <= pos.stopPrice) {
      const raw = Math.min(pos.stopPrice, c.close);
      const exitPx = slip(raw, "sell");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const proceeds = notional - exitComm;
      const pnl = proceeds - pos.entryPrice * pos.qty - pos.entryCommission;
      cash = cash + proceeds;
      trades.push({
        id: uuid(),
        side: "long",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: proceeds - pos.entryPrice * pos.qty,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "stop",
      });
      pos = null;
      markEquity(i, c);
      continue;
    }
    if (pos?.side === "short" && c.high >= pos.stopPrice) {
      const raw = Math.max(pos.stopPrice, c.close);
      const exitPx = slip(raw, "buy");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const pnl = pos.entryPrice * pos.qty - notional - pos.entryCommission - exitComm;
      cash = cash + (pos.entryPrice * pos.qty - notional - exitComm);
      trades.push({
        id: uuid(),
        side: "short",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: pos.entryPrice * pos.qty - notional,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "stop",
      });
      pos = null;
      markEquity(i, c);
      continue;
    }

    // Signal exits
    if (pos?.side === "long" && crossDown) {
      const exitPx = slip(c.close, "sell");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const proceeds = notional - exitComm;
      const pnl = proceeds - pos.entryPrice * pos.qty - pos.entryCommission;
      cash = cash + proceeds;
      trades.push({
        id: uuid(),
        side: "long",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: proceeds - pos.entryPrice * pos.qty,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "signal",
      });
      pos = null;
      markEquity(i, c);
      continue;
    }
    if (pos?.side === "short" && crossUp && cfg.allowShort) {
      const exitPx = slip(c.close, "buy");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const pnl = pos.entryPrice * pos.qty - notional - pos.entryCommission - exitComm;
      cash = cash + (pos.entryPrice * pos.qty - notional - exitComm);
      trades.push({
        id: uuid(),
        side: "short",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: pos.entryPrice * pos.qty - notional,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "signal",
      });
      pos = null;
      markEquity(i, c);
      continue;
    }

    // Entries
    if (!pos && crossUp) {
      const budget = (cash * cfg.positionPct) / 100;
      const entryPx = slip(c.close, "buy");
      const qty = budget / entryPx;
      if (qty <= 0) {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "zero_qty",
          code: RejectionCode.ZERO_QTY,
          intendedSide: "long",
        });
        continue;
      }
      const notional = entryPx * qty;
      const entryComm = comm(notional);
      const total = notional + entryComm;
      if (total > cash) {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "insufficient_cash",
          code: RejectionCode.INSUFFICIENT_CASH,
          intendedSide: "long",
        });
        continue;
      }
      cash -= total;
      pos = {
        side: "long",
        entryBar: i,
        entryPrice: entryPx,
        qty,
        stopPrice: entryPx - cfg.slAtrMult * a,
        entryCommission: entryComm,
      };
      markEquity(i, c);
      continue;
    }

    if (!pos && crossDown && cfg.allowShort) {
      const budget = (cash * cfg.positionPct) / 100;
      const entryPx = slip(c.close, "sell");
      const qty = budget / entryPx;
      if (qty <= 0) {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "zero_qty",
          code: RejectionCode.ZERO_QTY,
          intendedSide: "short",
        });
        continue;
      }
      const notional = entryPx * qty;
      const entryComm = comm(notional);
      if (entryComm > cash) {
        rejectedSignals.push({
          barIndex: i,
          time: c.openTime,
          reason: "insufficient_cash_commission",
          code: RejectionCode.INSUFFICIENT_CASH_COMMISSION,
          intendedSide: "short",
        });
        continue;
      }
      cash -= entryComm;
      pos = {
        side: "short",
        entryBar: i,
        entryPrice: entryPx,
        qty,
        stopPrice: entryPx + cfg.slAtrMult * a,
        entryCommission: entryComm,
      };
      markEquity(i, c);
      continue;
    }

    if (pos && crossUp && pos.side === "long") {
      rejectedSignals.push({
        barIndex: i,
        time: c.openTime,
        reason: "already_in_long",
        code: RejectionCode.ALREADY_IN_LONG,
        intendedSide: "long",
      });
    }
    if (pos && crossDown && pos.side === "short") {
      rejectedSignals.push({
        barIndex: i,
        time: c.openTime,
        reason: "already_in_short",
        code: RejectionCode.ALREADY_IN_SHORT,
        intendedSide: "short",
      });
    }
  }

  // Force close at last bar
  if (pos) {
    const i = candles.length - 1;
    const c = candles[i];
    if (pos.side === "long") {
      const exitPx = slip(c.close, "sell");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const proceeds = notional - exitComm;
      const pnl = proceeds - pos.entryPrice * pos.qty - pos.entryCommission;
      cash = cash + proceeds;
      trades.push({
        id: uuid(),
        side: "long",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: proceeds - pos.entryPrice * pos.qty,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "end",
      });
    } else {
      const exitPx = slip(c.close, "buy");
      const notional = exitPx * pos.qty;
      const exitComm = comm(notional);
      const pnl =
        pos.entryPrice * pos.qty - notional - pos.entryCommission - exitComm;
      cash = cash + (pos.entryPrice * pos.qty - notional - exitComm);
      trades.push({
        id: uuid(),
        side: "short",
        entryBarIndex: pos.entryBar,
        exitBarIndex: i,
        entryTime: candles[pos.entryBar].openTime,
        exitTime: c.openTime,
        entryPrice: pos.entryPrice,
        exitPrice: exitPx,
        qty: pos.qty,
        grossPnl: pos.entryPrice * pos.qty - notional,
        commissionPaid: pos.entryCommission + exitComm,
        netPnl: pnl,
        exitReason: "end",
      });
    }
    pos = null;
    equityCurve[equityCurve.length - 1] = cash;
  }

  const metrics = computeMetrics(
    cfg.initialEquity,
    equityCurve,
    trades,
  );

  return { metrics, trades, rejectedSignals, equityCurve };
}

function computeMetrics(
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
