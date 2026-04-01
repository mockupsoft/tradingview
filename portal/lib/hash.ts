import { createHash } from "crypto";
import type { Candle } from "./types";

/** Deterministic hash over normalized candle payload (UTC open times). */
export function hashCandles(candles: Candle[]): string {
  const payload = candles
    .map(
      (c) =>
        `${c.openTime},${c.open},${c.high},${c.low},${c.close},${c.volume},${c.closeTime}`,
    )
    .join("|");
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export function hashJson(obj: unknown): string {
  const s = JSON.stringify(obj);
  return createHash("sha256").update(s, "utf8").digest("hex");
}
