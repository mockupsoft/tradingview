import { compareCalibrationBatches } from "./compareCalibrationBatches";
import type { CalibrationReleaseDecisionResult } from "./calibrationDeploymentDecision";
import type { ReleaseDecisionKind } from "./calibrationDeploymentDecision";
import { decideCalibrationWinner } from "./calibrationDeploymentDecision";
import {
  CALIBRATION_THRESHOLD_PROFILES,
  type CalibrationThresholdProfileName,
} from "./calibrationDecisionThresholds";
import { buildCalibrationReleaseGate } from "./calibrationReleaseGate";
import type { CalibrationGateStatus } from "./calibrationReleaseGate";
import type { CalibrationValidationHistory } from "./replayCalibrationDecisions";

export const CALIBRATION_SENSITIVITY_PROFILE_ORDER: CalibrationThresholdProfileName[] =
  ["default", "conservative", "aggressive"];

export interface DecisionsByProfile {
  default: ReleaseDecisionKind;
  conservative: ReleaseDecisionKind;
  aggressive: ReleaseDecisionKind;
}

export interface GateByProfile {
  default: CalibrationGateStatus;
  conservative: CalibrationGateStatus;
  aggressive: CalibrationGateStatus;
}

export interface ConfidenceByProfile {
  default: string;
  conservative: string;
  aggressive: string;
}

export interface CalibrationSensitivityRow {
  id?: string;
  batchA: string;
  batchB: string;
  decisionsByProfile: DecisionsByProfile;
  gateByProfile: GateByProfile;
  confidenceByProfile: ConfidenceByProfile;
  /** Üç profilde karar türü aynı değilse true */
  decisionChanged: boolean;
  /** Üç profilde güven etiketi farklıysa true */
  confidenceChanged: boolean;
}

export interface CalibrationSensitivityAggregate {
  totalComparisons: number;
  identicalDecisionsCount: number;
  differingDecisionsCount: number;
  /** differingDecisionsCount / totalComparisons */
  sensitivityScore: number;
  /** default ile en çok ayrışan profiller (yüksekten düşüğe) */
  mostSensitiveProfiles: CalibrationThresholdProfileName[];
  /** default ile en az ayrışan */
  leastSensitiveProfiles: CalibrationThresholdProfileName[];
}

export type ThresholdImpactLevel = "high" | "medium" | "low" | "none";

export interface ThresholdImpactMap {
  ge50RtoUBlockRatio: ThresholdImpactLevel;
  globalUtoRBlockRatio: ThresholdImpactLevel;
  symbolRiskBlocking: ThresholdImpactLevel;
  confidencePolicy: ThresholdImpactLevel;
}

export interface CalibrationSensitivityAnalysis {
  generatedAt: string;
  aggregate: CalibrationSensitivityAggregate;
  rows: CalibrationSensitivityRow[];
  thresholdImpact: ThresholdImpactMap;
  dominantFactors: string[];
  deadThresholds: string[];
}

function hasGe50Risk(d: CalibrationReleaseDecisionResult): boolean {
  const t = [...d.blockingRisks, ...d.reasons].join(" ").toLowerCase();
  return t.includes("ge50");
}

function hasGlobalUtoRRisk(d: CalibrationReleaseDecisionResult): boolean {
  return [...d.blockingRisks, ...d.reasons].some(
    (s) => s.includes("global U→R") || s.includes("global U"),
  );
}

function hasSymbolRisk(d: CalibrationReleaseDecisionResult): boolean {
  return [...d.blockingRisks, ...d.reasons].some(
    (s) => s.includes("Sembol") || s.includes("sembol"),
  );
}

function impactLevel(
  flipShareAmongDiffering: number,
  varyShareAmongAll: number,
  differingDecisionsCount: number,
): ThresholdImpactLevel {
  if (differingDecisionsCount === 0 && varyShareAmongAll === 0) return "none";
  const x = Math.max(flipShareAmongDiffering, varyShareAmongAll * 0.5);
  if (x >= 0.35) return "high";
  if (x >= 0.12) return "medium";
  if (x > 0) return "low";
  return "none";
}

/**
 * Aynı geçmiş kayıtları üç profille çalıştırır; hangi eşiklerin kararı etkilediğine dair özet üretir (tuning değil, duyarlılık).
 */
export function analyzeCalibrationDecisionSensitivity(
  history: CalibrationValidationHistory,
): CalibrationSensitivityAnalysis {
  const rows: CalibrationSensitivityRow[] = [];
  let identicalDecisionsCount = 0;
  let differingDecisionsCount = 0;

  const disagreeWithDefault: Record<
    CalibrationThresholdProfileName,
    number
  > = {
    default: 0,
    conservative: 0,
    aggressive: 0,
  };

  let rowsGe50Varies = 0;
  let rowsGlobalVaries = 0;
  let rowsSymbolVaries = 0;
  let rowsConfidenceVaries = 0;

  let differingRowsWhereGe50Explains = 0;
  let differingRowsWhereGlobalExplains = 0;
  let differingRowsWhereSymbolExplains = 0;
  let differingRowsWhereConfidenceExplains = 0;

  let anyRowGe50Varies = false;
  let anyRowGlobalVaries = false;
  let anyRowSymbolVaries = false;
  let anyRowConfidenceVaries = false;

  for (const h of history.comparisons) {
    const decisions: Partial<Record<CalibrationThresholdProfileName, ReleaseDecisionKind>> =
      {};
    const gates: Partial<Record<CalibrationThresholdProfileName, CalibrationGateStatus>> =
      {};
    const confidences: Partial<Record<CalibrationThresholdProfileName, string>> =
      {};
    const full: Partial<
      Record<CalibrationThresholdProfileName, CalibrationReleaseDecisionResult>
    > = {};

    for (const p of CALIBRATION_SENSITIVITY_PROFILE_ORDER) {
      const th = CALIBRATION_THRESHOLD_PROFILES[p];
      const payload = compareCalibrationBatches(h.batchA, h.batchB, th);
      const dec = decideCalibrationWinner(payload, th);
      const gate = buildCalibrationReleaseGate(dec, th);
      decisions[p] = dec.decision;
      gates[p] = gate.gateStatus;
      confidences[p] = dec.confidence;
      full[p] = dec;
    }

    const d0 = decisions.default!;
    const dc = decisions.conservative!;
    const da = decisions.aggressive!;
    const decisionSet = new Set([d0, dc, da]);
    const decisionChanged = decisionSet.size > 1;

    const c0 = confidences.default!;
    const cc = confidences.conservative!;
    const ca = confidences.aggressive!;
    const confidenceChanged = new Set([c0, cc, ca]).size > 1;

    if (decisionChanged) differingDecisionsCount++;
    else identicalDecisionsCount++;

    for (const p of CALIBRATION_SENSITIVITY_PROFILE_ORDER) {
      if (p !== "default" && decisions[p] !== d0) {
        disagreeWithDefault[p]++;
      }
    }

    const fDef = full.default!;
    const fCon = full.conservative!;
    const fAgg = full.aggressive!;

    const ge50Flags = [
      hasGe50Risk(fDef),
      hasGe50Risk(fCon),
      hasGe50Risk(fAgg),
    ];
    const gFlags = [
      hasGlobalUtoRRisk(fDef),
      hasGlobalUtoRRisk(fCon),
      hasGlobalUtoRRisk(fAgg),
    ];
    const symFlags = [
      hasSymbolRisk(fDef),
      hasSymbolRisk(fCon),
      hasSymbolRisk(fAgg),
    ];

    const ge50Varies = new Set(ge50Flags).size > 1;
    const globalVaries = new Set(gFlags).size > 1;
    const symbolVaries = new Set(symFlags).size > 1;

    if (ge50Varies) {
      anyRowGe50Varies = true;
      rowsGe50Varies++;
    }
    if (globalVaries) {
      anyRowGlobalVaries = true;
      rowsGlobalVaries++;
    }
    if (symbolVaries) {
      anyRowSymbolVaries = true;
      rowsSymbolVaries++;
    }
    if (confidenceChanged) {
      anyRowConfidenceVaries = true;
      rowsConfidenceVaries++;
    }

    if (decisionChanged) {
      if (ge50Varies) differingRowsWhereGe50Explains++;
      if (globalVaries) differingRowsWhereGlobalExplains++;
      if (symbolVaries) differingRowsWhereSymbolExplains++;
      if (confidenceChanged) differingRowsWhereConfidenceExplains++;
    }

    rows.push({
      id: h.id,
      batchA: h.batchA,
      batchB: h.batchB,
      decisionsByProfile: {
        default: d0,
        conservative: dc,
        aggressive: da,
      },
      gateByProfile: {
        default: gates.default!,
        conservative: gates.conservative!,
        aggressive: gates.aggressive!,
      },
      confidenceByProfile: {
        default: c0,
        conservative: cc,
        aggressive: ca,
      },
      decisionChanged,
      confidenceChanged,
    });
  }

  const totalComparisons = history.comparisons.length;
  const sensitivityScore =
    totalComparisons > 0 ? differingDecisionsCount / totalComparisons : 0;

  const sideProfiles = (
    ["conservative", "aggressive"] as CalibrationThresholdProfileName[]
  ).sort((a, b) => disagreeWithDefault[b] - disagreeWithDefault[a]);

  const allThree: CalibrationThresholdProfileName[] = [
    "default",
    "conservative",
    "aggressive",
  ];

  const mostSensitiveProfiles: CalibrationThresholdProfileName[] =
    differingDecisionsCount === 0
      ? [...allThree]
      : sideProfiles.some((p) => disagreeWithDefault[p] > 0)
        ? [...sideProfiles]
        : ["default"];

  const leastSensitiveProfiles: CalibrationThresholdProfileName[] =
    differingDecisionsCount === 0
      ? [...allThree]
      : ["default", ...[...sideProfiles].reverse()];

  const d = Math.max(differingDecisionsCount, 1);
  const tot = Math.max(totalComparisons, 1);
  const thresholdImpact: ThresholdImpactMap = {
    ge50RtoUBlockRatio: impactLevel(
      differingRowsWhereGe50Explains / d,
      rowsGe50Varies / tot,
      differingDecisionsCount,
    ),
    globalUtoRBlockRatio: impactLevel(
      differingRowsWhereGlobalExplains / d,
      rowsGlobalVaries / tot,
      differingDecisionsCount,
    ),
    symbolRiskBlocking: impactLevel(
      differingRowsWhereSymbolExplains / d,
      rowsSymbolVaries / tot,
      differingDecisionsCount,
    ),
    confidencePolicy: impactLevel(
      differingRowsWhereConfidenceExplains / d,
      rowsConfidenceVaries / tot,
      differingDecisionsCount,
    ),
  };

  const dominantFactors: string[] = [];
  const orderRank: Record<ThresholdImpactLevel, number> = {
    high: 3,
    medium: 2,
    low: 1,
    none: 0,
  };
  const entries: [string, ThresholdImpactLevel][] = [
    ["ge50RtoUBlockRatio", thresholdImpact.ge50RtoUBlockRatio],
    ["globalUtoRBlockRatio", thresholdImpact.globalUtoRBlockRatio],
    ["symbolRiskBlocking", thresholdImpact.symbolRiskBlocking],
    ["confidencePolicy", thresholdImpact.confidencePolicy],
  ];
  entries.sort((a, b) => orderRank[b[1]] - orderRank[a[1]]);
  for (const [k, v] of entries) {
    if (v === "high" || v === "medium") dominantFactors.push(k);
  }
  if (dominantFactors.length === 0) {
    for (const [k, v] of entries) {
      if (v === "low") dominantFactors.push(k);
    }
  }

  const deadThresholds: string[] = [];
  if (!anyRowGe50Varies) deadThresholds.push("ge50RtoUBlockRatio");
  if (!anyRowGlobalVaries) deadThresholds.push("globalUtoRBlockRatio");
  if (!anyRowSymbolVaries) deadThresholds.push("symbolRiskBlocking");
  if (!anyRowConfidenceVaries) deadThresholds.push("confidencePolicy");

  return {
    generatedAt: new Date().toISOString(),
    aggregate: {
      totalComparisons,
      identicalDecisionsCount,
      differingDecisionsCount,
      sensitivityScore,
      mostSensitiveProfiles,
      leastSensitiveProfiles,
    },
    rows,
    thresholdImpact,
    dominantFactors,
    deadThresholds,
  };
}
