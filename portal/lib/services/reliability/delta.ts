import type { BlockedMetricKey, ReliabilityOutput } from "../../reliabilityTypes";

export type ReliabilityChangeType = "R→U" | "U→R" | "stable" | "baseline";

export interface ReliabilityDelta {
  delta_flags_added: string[];
  delta_flags_removed: string[];
  delta_blocked_added: BlockedMetricKey[];
  delta_blocked_removed: BlockedMetricKey[];
  changeType: ReliabilityChangeType;
}

function sortStrings(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
 * Eski ve yeni güvenilirlik çıktılarını karşılaştırır.
 * `oldRel` yoksa (persist edilmemiş analiz) changeType = baseline.
 */
export function computeReliabilityDelta(
  oldRel: ReliabilityOutput | null | undefined,
  newRel: ReliabilityOutput,
): ReliabilityDelta {
  const oldFlags = new Set(oldRel?.flags ?? []);
  const newFlags = new Set(newRel.flags);
  const oldBlocked = new Set(oldRel?.blockedMetrics ?? []);
  const newBlocked = new Set(newRel.blockedMetrics);

  const delta_flags_added = [...newFlags].filter((f) => !oldFlags.has(f)).sort(sortStrings);
  const delta_flags_removed = [...oldFlags].filter((f) => !newFlags.has(f)).sort(sortStrings);
  const delta_blocked_added = [...newBlocked].filter(
    (k) => !oldBlocked.has(k),
  ) as BlockedMetricKey[];
  delta_blocked_added.sort(sortStrings);
  const delta_blocked_removed = [...oldBlocked].filter(
    (k) => !newBlocked.has(k),
  ) as BlockedMetricKey[];
  delta_blocked_removed.sort(sortStrings);

  let changeType: ReliabilityChangeType;
  if (oldRel == null) {
    changeType = "baseline";
  } else {
    const o = oldRel.isReliable;
    const n = newRel.isReliable;
    if (o === true && n === false) changeType = "R→U";
    else if (o === false && n === true) changeType = "U→R";
    else changeType = "stable";
  }

  return {
    delta_flags_added,
    delta_flags_removed,
    delta_blocked_added,
    delta_blocked_removed,
    changeType,
  };
}
