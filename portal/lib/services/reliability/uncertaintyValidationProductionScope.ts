/**
 * Üretimde uncertainty doğrulaması için kullanılan karşılaştırmalar.
 * OK vs WARNING ileri pencere geometrisi altında operasyonel ölçülebilir değil; araştırma metrikleri olarak tutulur.
 */

import type { UncertaintyHistoryPreflightResult } from "./uncertaintyHistoryPreflight";

export const PRODUCTION_UNCERTAINTY_COMPARISONS = [
  "STRONG_vs_WARNING",
  "HIGH_vs_LOW_CONFIDENCE",
] as const;

export const RESEARCH_ONLY_UNCERTAINTY_COMPARISONS = ["OK_vs_WARNING"] as const;

export const OK_VS_WARNING_NOT_OPERATIONALLY_MEASURABLE =
  "OK vs WARNING is not operationally measurable under current forward-window rules; computed values are research-only and must not gate production export.";

/** export-calibration-history ile aynı eşikler (OW üretim önkoşulu değil). */
export const PRODUCTION_PREFLIGHT_MIN_SW_ABS = 25;
export const PRODUCTION_PREFLIGHT_MIN_SW_RATIO = 0.02;
export const PRODUCTION_PREFLIGHT_MIN_HL_ABS = 10;

export function isProductionUncertaintyPreflightSatisfied(
  pre: UncertaintyHistoryPreflightResult,
): boolean {
  const swOk =
    pre.eligibleStrongWarning >= PRODUCTION_PREFLIGHT_MIN_SW_ABS &&
    (pre.eligibleStrongWarningRatio ?? 0) >= PRODUCTION_PREFLIGHT_MIN_SW_RATIO;
  const hlOk = pre.eligibleHighLow >= PRODUCTION_PREFLIGHT_MIN_HL_ABS;
  return swOk && hlOk;
}
