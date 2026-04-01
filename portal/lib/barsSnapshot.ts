import type { Candle } from "./types";

export type BarsPayload =
  | Candle[]
  | { candles1h: Candle[]; candles4h?: Candle[] };

export function parseBarsJson(barsJson: string): {
  candles1h: Candle[];
  candles4h?: Candle[];
} {
  const raw = JSON.parse(barsJson) as BarsPayload;
  if (Array.isArray(raw)) {
    return { candles1h: raw };
  }
  return {
    candles1h: raw.candles1h,
    candles4h: raw.candles4h,
  };
}

export function serializeBars1h(candles1h: Candle[]): string {
  return JSON.stringify({ candles1h });
}

export function serializeBarsApex(
  candles1h: Candle[],
  candles4h: Candle[],
): string {
  return JSON.stringify({ candles1h, candles4h });
}
