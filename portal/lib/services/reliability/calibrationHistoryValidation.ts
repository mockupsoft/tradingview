/**
 * Kalibrasyon history.json satırları için hafif doğrulama (export / CI).
 */

import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";

export function pairKeyOrdered(a: string, b: string): string {
  return `${a}\0${b}`;
}

/** İlk görülen sırayı koruyarak yinelenen (batchA,batchB) satırlarını atar. */
export function dedupeOrderedPairs(
  pairs: Array<[string, string]>,
): Array<[string, string]> {
  const seen = new Set<string>();
  const out: Array<[string, string]> = [];
  for (const [a, b] of pairs) {
    if (a === b) continue;
    const k = pairKeyOrdered(a, b);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([a, b]);
  }
  return out;
}

export function assertNoSelfPairs(
  comparisons: CalibrationValidationHistory["comparisons"],
): void {
  for (let i = 0; i < comparisons.length; i++) {
    const c = comparisons[i]!;
    if (c.batchA === c.batchB) {
      throw new Error(
        `Invalid history row ${i} (${c.id ?? "no-id"}): batchA === batchB (${c.batchA})`,
      );
    }
  }
}

export function warnDuplicateOrderedPairs(
  comparisons: CalibrationValidationHistory["comparisons"],
): { duplicateCount: number; duplicateKeys: string[] } {
  const seen = new Map<string, number>();
  const dupKeys: string[] = [];
  for (const c of comparisons) {
    const k = pairKeyOrdered(c.batchA, c.batchB);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  for (const [k, n] of seen) {
    if (n > 1) dupKeys.push(k);
  }
  const duplicateCount = comparisons.length - seen.size;
  if (dupKeys.length > 0) {
    console.warn(
      `[calibration-history] ${duplicateCount} duplicate ordered pair row(s); ${dupKeys.length} key(s) repeated.`,
    );
  }
  return { duplicateCount, duplicateKeys: dupKeys };
}
