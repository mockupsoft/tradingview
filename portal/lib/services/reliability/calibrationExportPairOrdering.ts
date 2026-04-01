/**
 * Export history için (batchA,batchB) çift sırası — aynı çoklu küme, farklı deterministik permütasyon.
 * Kök sorun: allOrderedPairs i-major sırayla üretir; döngüsel tekrar uzun prefix-faz blokları yaratır.
 */

import { createHash } from "node:crypto";

export type PairOrderingMode =
  | "legacy"
  | "round_robin_batch_a"
  | "deterministic_sha256_sort"
  | "j_major_batch_b"
  | "interleave_legacy_halves"
  | "interleave_legacy_quarters";

/** i-major: önce batchA (i), sonra batchB (j) — uzun A-blokları. */
export function allOrderedPairs(batchIds: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < batchIds.length; i++) {
    for (let j = 0; j < batchIds.length; j++) {
      if (i === j) continue;
      out.push([batchIds[i]!, batchIds[j]!]);
    }
  }
  return out;
}

/** j-major: önce batchB (j), sonra batchA (i) — aynı çoklu küme, B-blokları. */
export function allOrderedPairsJMajor(
  batchIds: string[],
): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let j = 0; j < batchIds.length; j++) {
    for (let i = 0; i < batchIds.length; i++) {
      if (i === j) continue;
      out.push([batchIds[i]!, batchIds[j]!]);
    }
  }
  return out;
}

/**
 * Aynı çift kümesi; batchA indeksine göre round-robin — ardışık satırlarda farklı A aileleri.
 * Deterministik, çift başına tam bir kez (tam tur).
 */
export function roundRobinInterleaveByBatchA(
  batchIds: string[],
  orderedPairs: Array<[string, string]>,
): Array<[string, string]> {
  const indexOf = new Map<string, number>();
  for (let i = 0; i < batchIds.length; i++) indexOf.set(batchIds[i]!, i);

  const buckets: Array<Array<[string, string]>> = batchIds.map(() => []);
  for (const pair of orderedPairs) {
    const a = pair[0]!;
    const gi = indexOf.get(a);
    if (gi === undefined) continue;
    buckets[gi]!.push(pair);
  }

  const ptr = batchIds.map(() => 0);
  const out: Array<[string, string]> = [];
  let remaining = orderedPairs.length;
  while (remaining > 0) {
    for (let g = 0; g < batchIds.length; g++) {
      const b = buckets[g]!;
      const p = ptr[g]!;
      if (p < b.length) {
        out.push(b[p]!);
        ptr[g] = p + 1;
        remaining--;
      }
    }
  }
  return out;
}

/** Aynı çiftler; SHA-256 anahtarına göre sıralı — i-major blokları kırar, tekrarlanabilir. */
/**
 * i-major listeyi iki yarıya bölüp A[0],B[0],A[1],B[1],… — uzun tek-faz koşularını kırar, çift kümesi aynı.
 */
export function interleaveLegacyHalves(
  iMajorPairs: Array<[string, string]>,
): Array<[string, string]> {
  const n = iMajorPairs.length;
  const mid = Math.floor(n / 2);
  const first = iMajorPairs.slice(0, mid);
  const second = iMajorPairs.slice(mid);
  const out: Array<[string, string]> = [];
  const L = Math.max(first.length, second.length);
  for (let k = 0; k < L; k++) {
    if (k < first.length) out.push(first[k]!);
    if (k < second.length) out.push(second[k]!);
  }
  return out;
}

/** i-major’ı 4 parçaya bölüp round-robin — daha fazla yerel karışım (aynı çiftler). */
export function interleaveLegacyQuarters(
  iMajorPairs: Array<[string, string]>,
): Array<[string, string]> {
  const n = iMajorPairs.length;
  const q = 4;
  const chunk = Math.ceil(n / q);
  const buckets: Array<Array<[string, string]>> = [];
  for (let b = 0; b < q; b++) {
    buckets.push(
      iMajorPairs.slice(b * chunk, Math.min((b + 1) * chunk, n)),
    );
  }
  const ptr = [0, 0, 0, 0];
  const out: Array<[string, string]> = [];
  let remaining = n;
  while (remaining > 0) {
    for (let g = 0; g < q; g++) {
      const bucket = buckets[g]!;
      const p = ptr[g]!;
      if (p < bucket.length) {
        out.push(bucket[p]!);
        ptr[g] = p + 1;
        remaining--;
      }
    }
  }
  return out;
}

export function sortPairsByDeterministicHash(
  orderedPairs: Array<[string, string]>,
): Array<[string, string]> {
  return [...orderedPairs].sort((p, q) => {
    const a = p[0]!;
    const b = p[1]!;
    const c = q[0]!;
    const d = q[1]!;
    const hp = createHash("sha256").update(`${a}\0${b}`, "utf8").digest("hex");
    const hq = createHash("sha256").update(`${c}\0${d}`, "utf8").digest("hex");
    if (hp !== hq) return hp.localeCompare(hq);
    return a.localeCompare(c) || b.localeCompare(d);
  });
}

export function pickPairSequence(
  mode: PairOrderingMode,
  batchIds: string[],
): Array<[string, string]> {
  if (mode === "legacy") return allOrderedPairs(batchIds);
  if (mode === "j_major_batch_b") return allOrderedPairsJMajor(batchIds);
  const base = allOrderedPairs(batchIds);
  if (mode === "interleave_legacy_halves") return interleaveLegacyHalves(base);
  if (mode === "interleave_legacy_quarters")
    return interleaveLegacyQuarters(base);
  if (mode === "round_robin_batch_a")
    return roundRobinInterleaveByBatchA(batchIds, base);
  return sortPairsByDeterministicHash(base);
}
