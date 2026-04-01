export type Interval = "1h";

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
}

export interface DataQualityReport {
  ok: boolean;
  warnings: string[];
  errors: string[];
  rowCount: number;
  rangeStartMs: number;
  rangeEndMs: number;
  duplicateTimestamps: number;
  /** Expected 1h step in ms */
  expectedStepMs: number;
  gapCount: number;
}

/** Strategy config for built-in `simple_ema_v1` reference engine. */
export interface SimpleEmaConfig {
  type: "simple_ema_v1";
  fast: number;
  slow: number;
  atrPeriod: number;
  slAtrMult: number;
  /** Percent of equity allocated per position (0–100). */
  positionPct: number;
  commissionPct: number;
  slippagePct: number;
  initialEquity: number;
  allowShort: boolean;
}

/** APEX v16.1 — portal port (see Pine script + lib/engine/apexV16). */
export interface ApexV16Config {
  type: "apex_v16";
  chartIs1h: boolean;
  tradingProfile: "custom" | "1h_strict" | "2h_balanced";
  autoTFProfile: boolean;
  autoScaleCEFor1H: boolean;
  ceLen: number;
  ceMult: number;
  emaLen: number;
  useEMAFilter: boolean;
  useADX: boolean;
  adxLen: number;
  adxMinTrend: number;
  adxTrendMode: number;
  adxChopMode: number;
  ceMinBars: number;
  relaxCeDurationEarlyBars: boolean;
  minBarsBetweenEntries: number;
  entriesOnlyInTrend: boolean;
  disableBreakoutInChop: boolean;
  useMinAdxAll: boolean;
  minAdxAll: number;
  symmetryPreset: "legacy" | "balanced_slope" | "balanced_dmi";
  useHTFLongFilter: boolean;
  htfLongMode: "ema_bullish" | "ce_bullish";
  useHTFShortFilter: boolean;
  htfTimeframeHours: number;
  htfShortMode: "ema_bearish" | "ce_bearish";
  useMTFEMAAlignment: boolean;
  rsiLen: number;
  useRSI: boolean;
  useVolSpike: boolean;
  volLen: number;
  volTrendMult: number;
  volChopMult: number;
  useCandle: boolean;
  useATRFilter: boolean;
  atrFilterLen: number;
  atrTrendMult: number;
  atrChopMult: number;
  useBreakout: boolean;
  breakoutLen: number;
  breakoutVolMult: number;
  requireEMASlope: boolean;
  useShortOpt: boolean;
  shortRsiMax: number;
  shortAdxMin: number;
  requireMinusDI: boolean;
  useProfitLock: boolean;
  profitLockATR: number;
  profitLockBuffer: number;
  riskPct: number;
  leverage: number;
  atrLen: number;
  slMult: number;
  tp1RR: number;
  tp1Pct: number;
  tp2RR: number;
  tp2Pct: number;
  useBE: boolean;
  useTrail: boolean;
  trailMult: number;
  useTimeExit: boolean;
  maxBars: number;
  cooldownBars: number;
  qtyStep: number;
  minQty: number;
  minNotional: number;
  useSeparateShortExits: boolean;
  tp1RR_S: number;
  tp2RR_S: number;
  trailMult_S: number;
  maxBars_S: number;
  useProfitLockS: boolean;
  profitLockATR_S: number;
  profitLockBuffer_S: number;
  commissionPct: number;
  slippagePct: number;
  initialEquity: number;
  mintick: number;
}

export type StrategyConfig = SimpleEmaConfig | ApexV16Config;

export interface TradeRecord {
  id: string;
  side: "long" | "short";
  entryBarIndex: number;
  exitBarIndex: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  grossPnl: number;
  commissionPaid: number;
  netPnl: number;
  exitReason: string;
}

export interface RejectedSignal {
  barIndex: number;
  time: number;
  /** Human-readable (backwards compatible). */
  reason: string;
  intendedSide: "long" | "short";
  /** Stable code for aggregation — see `rejectionCodes.ts`. */
  code?: string;
}

export interface BacktestResult {
  metrics: Metrics;
  trades: TradeRecord[];
  rejectedSignals: RejectedSignal[];
  equityCurve: number[];
}

export interface Metrics {
  netReturnPct: number;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  avgWin: number;
  avgLoss: number;
  avgHoldBars: number;
  grossProfit: number;
  grossLoss: number;
}

export interface RunManifest {
  engineVersion: string;
  configHash: string;
  dataHash: string;
  symbol: string;
  interval: Interval;
  rangeStartMs: number;
  rangeEndMs: number;
  dataSource: string;
  strategyName: string;
  strategyType: string;
}
