/**
 * Tolerances aligned with `scripts/parity-diff.mjs`.
 */
export const PARITY_TOLERANCE = {
  netReturnPct: 1.5,
  totalTrades: 1,
  profitFactor: 0.15,
  maxDrawdownPct: 2,
} as const;

const KEYS = [
  "netReturnPct",
  "totalTrades",
  "profitFactor",
  "maxDrawdownPct",
] as const;

export type ParityMetrics = Partial<
  Record<(typeof KEYS)[number], number>
>;

export interface ParityCheckResult {
  tradeCountDiff: number;
  pnlDiff: number;
  status: "PASS" | "FAIL";
  details: {
    key: string;
    portal: number | undefined;
    tv: number | undefined;
    delta: number;
    pass: boolean;
  }[];
}

export function checkParity(
  portalMetrics: ParityMetrics,
  tvMetrics: ParityMetrics,
): ParityCheckResult {
  const details: ParityCheckResult["details"] = [];
  let allPass = true;

  for (const k of KEYS) {
    const va = portalMetrics[k];
    const vb = tvMetrics[k];
    if (va === undefined || vb === undefined) {
      allPass = false;
      details.push({
        key: k,
        portal: va,
        tv: vb,
        delta: NaN,
        pass: false,
      });
      continue;
    }
    const tol =
      k === "totalTrades"
        ? PARITY_TOLERANCE.totalTrades
        : PARITY_TOLERANCE[k];
    const delta = vb - va;
    const pass =
      k === "totalTrades"
        ? Math.abs(delta) <= tol
        : Math.abs(delta) <= tol;
    if (!pass) allPass = false;
    details.push({ key: k, portal: va, tv: vb, delta, pass });
  }

  const tc = portalMetrics.totalTrades ?? 0;
  const tvTc = tvMetrics.totalTrades ?? 0;
  const pnlP = portalMetrics.netReturnPct ?? 0;
  const pnlT = tvMetrics.netReturnPct ?? 0;

  return {
    tradeCountDiff: tvTc - tc,
    pnlDiff: pnlT - pnlP,
    status: allPass ? "PASS" : "FAIL",
    details,
  };
}
