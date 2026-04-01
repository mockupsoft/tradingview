import type { Candle, DataQualityReport } from "./types";

const MIN_BARS_DEFAULT = 80;
const HOUR_MS = 60 * 60 * 1000;
/** Strict mode: gaps block run, coverage & UTC checks enforced. */
const COVERAGE_MIN = 0.95;
const UTC_ALIGN_MAX_BAD_RATIO = 0.05;

export function assessDataQuality(
  candles: Candle[],
  opts?: {
    minBars?: number;
    /** When true: no gaps, min coverage, UTC-aligned opens. */
    strictFull?: boolean;
  },
): DataQualityReport {
  const minBars = opts?.minBars ?? MIN_BARS_DEFAULT;
  const strictFull = opts?.strictFull === true;
  const warnings: string[] = [];
  const errors: string[] = [];

  if (candles.length === 0) {
    return {
      ok: false,
      warnings,
      errors: ["No candles returned."],
      rowCount: 0,
      rangeStartMs: 0,
      rangeEndMs: 0,
      duplicateTimestamps: 0,
      expectedStepMs: HOUR_MS,
      gapCount: 0,
    };
  }

  const sorted = [...candles].sort((a, b) => a.openTime - b.openTime);
  const seen = new Set<number>();
  let duplicateTimestamps = 0;
  for (const c of sorted) {
    if (seen.has(c.openTime)) duplicateTimestamps++;
    seen.add(c.openTime);
  }
  if (duplicateTimestamps > 0) {
    errors.push(`Duplicate openTime rows: ${duplicateTimestamps}`);
  }

  let gapCount = 0;
  for (let i = 1; i < sorted.length; i++) {
    const delta = sorted[i].openTime - sorted[i - 1].openTime;
    if (delta > HOUR_MS * 1.5) gapCount++;
  }
  if (gapCount > 0) {
    const msg = `Detected ${gapCount} gap(s) larger than 1.5h — may affect bar-close parity.`;
    if (strictFull) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  if (sorted.length < minBars) {
    errors.push(
      `Insufficient bars: ${sorted.length} < minimum ${minBars} for stable indicators.`,
    );
  }

  const rangeStartMs = sorted[0].openTime;
  const rangeEndMs = sorted[sorted.length - 1].closeTime;

  if (strictFull && sorted.length >= 2) {
    const spanMs = rangeEndMs - rangeStartMs;
    const expectedBars = Math.max(1, Math.floor(spanMs / HOUR_MS) + 1);
    const coverage = sorted.length / expectedBars;
    if (coverage < COVERAGE_MIN) {
      errors.push(
        `Coverage ${(coverage * 100).toFixed(1)}% < ${COVERAGE_MIN * 100}% (expected ~${expectedBars} bars in range).`,
      );
    }
    let badUtc = 0;
    for (const c of sorted) {
      if (c.openTime % HOUR_MS !== 0) badUtc++;
    }
    const badRatio = badUtc / sorted.length;
    if (badRatio > UTC_ALIGN_MAX_BAD_RATIO) {
      errors.push(
        `UTC alignment: ${badUtc} / ${sorted.length} bars have openTime not on hour boundary (>${(UTC_ALIGN_MAX_BAD_RATIO * 100).toFixed(0)}%).`,
      );
    }
  }

  const ok = errors.length === 0;

  return {
    ok,
    warnings,
    errors,
    rowCount: sorted.length,
    rangeStartMs,
    rangeEndMs,
    duplicateTimestamps,
    expectedStepMs: HOUR_MS,
    gapCount,
  };
}
