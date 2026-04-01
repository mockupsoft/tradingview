import type { CoverageGateStatus } from "./calibrationCoverageGate";
import type { DecisionConfidenceLevel } from "./calibrationDeploymentDecision";

export interface UncertaintyHistoryPreflightResult {
  totalComparisons: number;
  forwardWindowIndices: number;
  eligibleStrongWarning: number;
  eligibleOkWarning: number;
  eligibleHighLow: number;
  eligibleAllThree: number;
  /** Pay: eligibleStrongWarning / forwardWindowIndices */
  eligibleStrongWarningRatio: number | null;
}

function windowHasBothStatuses(
  rowStatus: CoverageGateStatus[],
  start: number,
  end: number,
  a: CoverageGateStatus,
  b: CoverageGateStatus,
): boolean {
  let ha = false,
    hb = false;
  for (let j = start; j < end && j < rowStatus.length; j++) {
    if (rowStatus[j] === a) ha = true;
    if (rowStatus[j] === b) hb = true;
    if (ha && hb) return true;
  }
  return false;
}

function windowHasBothConf(
  rowConf: DecisionConfidenceLevel[],
  start: number,
  end: number,
  ca: DecisionConfidenceLevel,
  cb: DecisionConfidenceLevel,
): boolean {
  let ha = false,
    hb = false;
  for (let j = start; j < end && j < rowConf.length; j++) {
    if (rowConf[j] === ca) ha = true;
    if (rowConf[j] === cb) hb = true;
    if (ha && hb) return true;
  }
  return false;
}

/**
 * Validator ile aynı ileri pencere: [i+1+H, i+1+H+K).
 */
export function preflightUncertaintyHistoryReadiness(
  rowStatus: CoverageGateStatus[],
  rowConf: DecisionConfidenceLevel[],
  options: { horizonSkip: number; windowSize: number },
): UncertaintyHistoryPreflightResult {
  const n = rowStatus.length;
  const H = options.horizonSkip;
  const K = options.windowSize;
  let forwardWindowIndices = 0;
  let eligibleStrongWarning = 0;
  let eligibleOkWarning = 0;
  let eligibleHighLow = 0;
  let eligibleAllThree = 0;

  for (let i = 0; i < n; i++) {
    const forwardStart = i + 1 + H;
    const forwardEnd = forwardStart + K;
    if (forwardEnd > n) continue;
    forwardWindowIndices++;

    const sw = windowHasBothStatuses(
      rowStatus,
      forwardStart,
      forwardEnd,
      "STRONG",
      "WARNING",
    );
    const ow = windowHasBothStatuses(
      rowStatus,
      forwardStart,
      forwardEnd,
      "OK",
      "WARNING",
    );
    const hl = windowHasBothConf(
      rowConf,
      forwardStart,
      forwardEnd,
      "high",
      "low",
    );

    if (sw) eligibleStrongWarning++;
    if (ow) eligibleOkWarning++;
    if (hl) eligibleHighLow++;
    if (sw && ow && hl) eligibleAllThree++;
  }

  return {
    totalComparisons: n,
    forwardWindowIndices,
    eligibleStrongWarning,
    eligibleOkWarning,
    eligibleHighLow,
    eligibleAllThree,
    eligibleStrongWarningRatio:
      forwardWindowIndices > 0
        ? eligibleStrongWarning / forwardWindowIndices
        : null,
  };
}
