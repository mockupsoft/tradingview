import type { SimpleEmaConfig } from "./types";

export const defaultSimpleEmaConfig = (): SimpleEmaConfig => ({
  type: "simple_ema_v1",
  fast: 12,
  slow: 26,
  atrPeriod: 14,
  slAtrMult: 1.5,
  positionPct: 100,
  commissionPct: 0.045,
  slippagePct: 0.02,
  initialEquity: 1000,
  allowShort: false,
});
