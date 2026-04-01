/**
 * Kullanım:
 *   npm run validate:calibration-decisions -- <history.json> [--profile=conservative]
 *   npm run validate:calibration-decisions -- <history.json> --compare-profiles=default,conservative,aggressive
 *   npm run validate:calibration-decisions -- <history.json> [--profile=...] --dominance
 *   npm run validate:calibration-decisions -- <history.json> [--profile=...] --coverage
 *   npm run validate:calibration-decisions -- <history.json> [--profile=...] --coverage-effectiveness
 *   npm run validate:calibration-decisions -- <history.json> [--profile=...] --uncertainty-validation [--uv-h=0] [--uv-k=25] [--uv-epsilon=0.02]
 */
import fs from "node:fs";
import path from "node:path";

import { analyzeCoverageGateEffectiveness } from "../lib/services/reliability/analyzeCoverageGateEffectiveness";
import { formatCoverageGateEffectivenessReport } from "../lib/services/reliability/formatCoverageGateEffectiveness";
import { analyzeCalibrationDatasetCoverage } from "../lib/services/reliability/analyzeCalibrationDatasetCoverage";
import { formatCalibrationDatasetCoverage } from "../lib/services/reliability/formatCalibrationDatasetCoverage";
import { analyzeCalibrationDecisionDominance } from "../lib/services/reliability/analyzeCalibrationDecisionDominance";
import { formatCalibrationDecisionDominance } from "../lib/services/reliability/formatCalibrationDecisionDominance";
import { analyzeCalibrationDecisionSensitivity } from "../lib/services/reliability/analyzeCalibrationDecisionSensitivity";
import { formatCalibrationSensitivityAnalysis } from "../lib/services/reliability/formatCalibrationSensitivityAnalysis";
import { compareCalibrationBatches } from "../lib/services/reliability/compareCalibrationBatches";
import { formatCalibrationDecisionTrace } from "../lib/services/reliability/formatCalibrationDecisionTrace";
import { traceCalibrationDecisionFlow } from "../lib/services/reliability/traceCalibrationDecisionFlow";
import { analyzeCalibrationThresholdTuning } from "../lib/services/reliability/analyzeCalibrationThresholdTuning";
import { formatCalibrationThresholdTuningAnalysis } from "../lib/services/reliability/formatCalibrationThresholdTuningAnalysis";
import {
  formatCalibrationProfileComparisonSummary,
  formatCalibrationValidationSummary,
  formatReleaseGateDecisionQualitySummaryTr,
} from "../lib/services/reliability/formatCalibrationValidationReport";
import {
  getCalibrationThresholdProfile,
  isCalibrationThresholdProfileName,
  type CalibrationThresholdProfileName,
} from "../lib/services/reliability/calibrationDecisionThresholds";
import {
  compareCalibrationValidationProfiles,
  replayCalibrationDecisions,
  type CalibrationValidationHistory,
} from "../lib/services/reliability/replayCalibrationDecisions";
import {
  DEFAULT_UNCERTAINTY_VALIDATION_OPTIONS,
  validateUncertaintyHintPredictiveness,
} from "../lib/services/reliability/validateUncertaintyHintPredictiveness";
import { formatUncertaintyHintValidationReport } from "../lib/services/reliability/formatUncertaintyHintValidation";

function parseValidateArgv(argv: string[]): {
  profileArg: string | undefined;
  compareProfilesArg: string | undefined;
  sensitivity: boolean;
  traceSample: boolean;
  dominance: boolean;
  coverage: boolean;
  coverageEffectiveness: boolean;
  uncertaintyValidation: boolean;
  uvH: number | undefined;
  uvK: number | undefined;
  uvEpsilon: number | undefined;
  positional: string[];
} {
  const positional: string[] = [];
  let profileArg: string | undefined;
  let compareProfilesArg: string | undefined;
  let sensitivity = false;
  let traceSample = false;
  let dominance = false;
  let coverage = false;
  let coverageEffectiveness = false;
  let uncertaintyValidation = false;
  let uvH: number | undefined;
  let uvK: number | undefined;
  let uvEpsilon: number | undefined;
  for (const a of argv) {
    if (a === "--sensitivity") {
      sensitivity = true;
    } else if (a === "--trace-sample") {
      traceSample = true;
    } else if (a === "--dominance") {
      dominance = true;
    } else if (a === "--coverage") {
      coverage = true;
    } else if (a === "--coverage-effectiveness") {
      coverageEffectiveness = true;
    } else if (a === "--uncertainty-validation") {
      uncertaintyValidation = true;
    } else if (a.startsWith("--uv-h=")) {
      uvH = Number(a.slice("--uv-h=".length));
    } else if (a.startsWith("--uv-k=")) {
      uvK = Number(a.slice("--uv-k=".length));
    } else if (a.startsWith("--uv-epsilon=")) {
      uvEpsilon = Number(a.slice("--uv-epsilon=".length));
    } else if (a.startsWith("--profile=")) {
      profileArg = a.slice("--profile=".length).trim();
    } else if (a.startsWith("--compare-profiles=")) {
      compareProfilesArg = a.slice("--compare-profiles=".length).trim();
    } else if (!a.startsWith("--")) {
      positional.push(a);
    }
  }
  return {
    profileArg,
    compareProfilesArg,
    sensitivity,
    traceSample,
    dominance,
    coverage,
    coverageEffectiveness,
    uncertaintyValidation,
    uvH,
    uvK,
    uvEpsilon,
    positional,
  };
}

function parseProfileListCsv(
  csv: string,
): CalibrationThresholdProfileName[] {
  const names = csv
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const out: CalibrationThresholdProfileName[] = [];
  for (const n of names) {
    if (!isCalibrationThresholdProfileName(n)) {
      throw new Error(
        `Geçersiz profil adı: "${n}". Geçerli: default, conservative, aggressive`,
      );
    }
    out.push(n);
  }
  return out;
}

const {
  profileArg,
  compareProfilesArg,
  sensitivity,
  traceSample,
  dominance,
  coverage,
  coverageEffectiveness,
  uncertaintyValidation,
  uvH,
  uvK,
  uvEpsilon,
  positional,
} = parseValidateArgv(process.argv.slice(2));
const fileArg = positional[0];

if (!fileArg?.trim()) {
  console.error(
    "Kullanım: npm run validate:calibration-decisions -- <history.json> [--profile=...] [--compare-profiles=...] [--sensitivity] [--trace-sample] [--dominance] [--coverage] [--coverage-effectiveness] [--uncertainty-validation]",
  );
  process.exit(1);
}

const abs = path.resolve(fileArg);
const raw = fs.readFileSync(abs, "utf8");
let history: CalibrationValidationHistory;
try {
  history = JSON.parse(raw) as CalibrationValidationHistory;
} catch {
  console.error("Geçersiz JSON:", abs);
  process.exit(1);
}

if (!history.comparisons || !Array.isArray(history.comparisons)) {
  console.error('Beklenen şekil: { "comparisons": [ ... ] }');
  process.exit(1);
}

if (sensitivity && compareProfilesArg) {
  console.error("--sensitivity ve --compare-profiles birlikte kullanılamaz.");
  process.exit(1);
}

const analysisModeCount =
  Number(sensitivity) +
  Number(traceSample) +
  Number(dominance) +
  Number(coverage) +
  Number(coverageEffectiveness) +
  Number(uncertaintyValidation);

if (analysisModeCount > 1) {
  console.error(
    "Birden fazla analiz modu seçilemez: --sensitivity, --trace-sample, --dominance, --coverage, --coverage-effectiveness, --uncertainty-validation",
  );
  process.exit(1);
}

if (compareProfilesArg && analysisModeCount > 0) {
  console.error(
    "--compare-profiles yalnızca varsayılan replay çıktısı ile kullanılabilir (diğer analiz bayraklarını kaldırın).",
  );
  process.exit(1);
}

if (traceSample) {
  if (history.comparisons.length === 0) {
    console.error("Geçmiş boş; karar izi üretilemez.");
    process.exit(1);
  }
  const first = history.comparisons[0]!;
  const th = getCalibrationThresholdProfile(profileArg);
  const payload = compareCalibrationBatches(first.batchA, first.batchB, th);
  const tr = traceCalibrationDecisionFlow(payload, th);
  console.log(
    JSON.stringify(
      {
        sample: {
          id: first.id,
          batchA: first.batchA,
          batchB: first.batchB,
        },
        trace: tr,
      },
      null,
      2,
    ),
  );
  console.log("\n" + formatCalibrationDecisionTrace(tr));
  process.exit(0);
}

if (dominance) {
  let profileName: CalibrationThresholdProfileName = "default";
  if (profileArg) {
    if (!isCalibrationThresholdProfileName(profileArg)) {
      console.error(
        `Geçersiz profil: "${profileArg}". Geçerli: default, conservative, aggressive`,
      );
      process.exit(1);
    }
    profileName = profileArg;
  }
  const th = getCalibrationThresholdProfile(profileName);
  const dom = analyzeCalibrationDecisionDominance(history, th);
  console.log(JSON.stringify(dom, null, 2));
  console.log("\n" + formatCalibrationDecisionDominance(dom));
  process.exit(0);
}

if (coverage) {
  let profileName: CalibrationThresholdProfileName = "default";
  if (profileArg) {
    if (!isCalibrationThresholdProfileName(profileArg)) {
      console.error(
        `Geçersiz profil: "${profileArg}". Geçerli: default, conservative, aggressive`,
      );
      process.exit(1);
    }
    profileName = profileArg;
  }
  const th = getCalibrationThresholdProfile(profileName);
  const cov = analyzeCalibrationDatasetCoverage(history, th);
  console.log(JSON.stringify(cov, null, 2));
  console.log("\n" + formatCalibrationDatasetCoverage(cov));
  process.exit(0);
}

if (coverageEffectiveness) {
  let profileName: CalibrationThresholdProfileName = "default";
  if (profileArg) {
    if (!isCalibrationThresholdProfileName(profileArg)) {
      console.error(
        `Geçersiz profil: "${profileArg}". Geçerli: default, conservative, aggressive`,
      );
      process.exit(1);
    }
    profileName = profileArg;
  }
  const th = getCalibrationThresholdProfile(profileName);
  const eff = analyzeCoverageGateEffectiveness(history, th);
  console.log(JSON.stringify(eff, null, 2));
  console.log("\n" + formatCoverageGateEffectivenessReport(eff));
  process.exit(0);
}

if (uncertaintyValidation) {
  let profileName: CalibrationThresholdProfileName = "default";
  if (profileArg) {
    if (!isCalibrationThresholdProfileName(profileArg)) {
      console.error(
        `Geçersiz profil: "${profileArg}". Geçerli: default, conservative, aggressive`,
      );
      process.exit(1);
    }
    profileName = profileArg;
  }
  const th = getCalibrationThresholdProfile(profileName);
  const uvOpts = {
    ...DEFAULT_UNCERTAINTY_VALIDATION_OPTIONS,
    ...(uvH !== undefined && !Number.isNaN(uvH)
      ? { forwardHorizonSkip: uvH }
      : {}),
    ...(uvK !== undefined && !Number.isNaN(uvK)
      ? { forwardWindowSize: uvK }
      : {}),
    ...(uvEpsilon !== undefined && !Number.isNaN(uvEpsilon)
      ? { outcomeEpsilon: uvEpsilon }
      : {}),
  };
  const uv = validateUncertaintyHintPredictiveness(history, th, uvOpts);
  console.log(JSON.stringify(uv, null, 2));
  console.log("\n" + formatUncertaintyHintValidationReport(uv));
  process.exit(0);
}

if (sensitivity) {
  const sens = analyzeCalibrationDecisionSensitivity(history);
  console.log(JSON.stringify(sens, null, 2));
  console.log("\n" + formatCalibrationSensitivityAnalysis(sens));
  process.exit(0);
}

if (compareProfilesArg) {
  let profiles: CalibrationThresholdProfileName[];
  try {
    profiles = parseProfileListCsv(compareProfilesArg);
  } catch (e) {
    console.error(String(e));
    process.exit(1);
  }
  const rows = compareCalibrationValidationProfiles(history, profiles);
  console.log(JSON.stringify(rows, null, 2));
  console.log("\n" + formatCalibrationProfileComparisonSummary(rows));
  process.exit(0);
}

let profileOption: { profile?: CalibrationThresholdProfileName } | undefined;
if (profileArg) {
  if (!isCalibrationThresholdProfileName(profileArg)) {
    console.error(
      `Geçersiz profil: "${profileArg}". Geçerli: default, conservative, aggressive`,
    );
    process.exit(1);
  }
  profileOption = { profile: profileArg };
}

const report = replayCalibrationDecisions(history, profileOption);
const tuning = analyzeCalibrationThresholdTuning(report);

console.log(JSON.stringify(report, null, 2));
console.log("\n" + formatCalibrationValidationSummary(report));
console.log("\n" + formatReleaseGateDecisionQualitySummaryTr(report));
console.log("\n" + formatCalibrationThresholdTuningAnalysis(tuning));
