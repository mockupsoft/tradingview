/**
 * Kullanım:
 *   npm run compare:calibration -- <batch_id_A> <batch_id_B> [--profile=conservative|aggressive|default] [--history=<validation_history.json>]
 * Çıkış kodu: gate PASS=0, SOFT_FAIL=20, HARD_FAIL=30; argüman hatası=1
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyReleaseDecisionWithCoverageGate,
  attachDatasetCoverageToComparison,
  computeCalibrationCoverageImpact,
  formatCoverageGateCliSection,
  type CalibrationCoverageImpact,
} from "../lib/services/reliability/calibrationCoverageGate";
import { compareCalibrationBatches } from "../lib/services/reliability/compareCalibrationBatches";
import { decideCalibrationWinner } from "../lib/services/reliability/calibrationDeploymentDecision";
import {
  getCalibrationThresholdProfile,
  isCalibrationThresholdProfileName,
  type CalibrationThresholdProfileName,
} from "../lib/services/reliability/calibrationDecisionThresholds";
import {
  buildCalibrationComparisonArtifact,
  calibrationArtifactFilenameBase,
} from "../lib/services/reliability/calibrationComparisonArtifact";
import { formatCalibrationComparison } from "../lib/services/reliability/formatCalibrationComparison";
import { formatCalibrationDecision } from "../lib/services/reliability/formatCalibrationDecision";
import { buildCalibrationReleaseGate } from "../lib/services/reliability/calibrationReleaseGate";
import { formatCalibrationReleaseGate } from "../lib/services/reliability/formatCalibrationReleaseGate";
import { formatCalibrationArtifactMarkdown } from "../lib/services/reliability/formatCalibrationArtifactMarkdown";
import { formatCalibrationDecisionTrace } from "../lib/services/reliability/formatCalibrationDecisionTrace";
import { traceCalibrationDecisionFlow } from "../lib/services/reliability/traceCalibrationDecisionFlow";
import type { CalibrationValidationHistory } from "../lib/services/reliability/replayCalibrationDecisions";

function parseArgs(argv: string[]): {
  profileArg: string | undefined;
  historyPath: string | undefined;
  trace: boolean;
  positional: string[];
} {
  const positional: string[] = [];
  let profileArg: string | undefined;
  let historyPath: string | undefined;
  let trace = false;
  for (const a of argv) {
    if (a === "--trace") {
      trace = true;
    } else if (a.startsWith("--history=")) {
      historyPath = a.slice("--history=".length).trim();
    } else if (a.startsWith("--profile=")) {
      profileArg = a.slice("--profile=".length).trim();
    } else if (!a.startsWith("--")) {
      positional.push(a);
    }
  }
  return { profileArg, historyPath, trace, positional };
}

const { profileArg, historyPath, trace: traceFlag, positional } = parseArgs(
  process.argv.slice(2),
);
const batchA = positional[0];
const batchB = positional[1];

if (!batchA?.trim() || !batchB?.trim()) {
  console.error(
    "Kullanım: npm run compare:calibration -- <batch_id_A> <batch_id_B> [--profile=...] [--history=<validation_history.json>] [--trace]",
  );
  process.exit(1);
}

let thresholds;
try {
  thresholds = getCalibrationThresholdProfile(profileArg);
} catch (e) {
  console.error(String(e));
  process.exit(1);
}

const profileLabel: CalibrationThresholdProfileName | "custom" =
  profileArg && isCalibrationThresholdProfileName(profileArg)
    ? profileArg
    : "default";

console.log(`Aktif threshold profili: ${profileLabel}`);

const baseComparison = compareCalibrationBatches(batchA, batchB, thresholds);

let history: CalibrationValidationHistory | undefined;
if (historyPath?.trim()) {
  const absHist = path.resolve(historyPath.trim());
  try {
    const raw = fs.readFileSync(absHist, "utf8");
    history = JSON.parse(raw) as CalibrationValidationHistory;
    if (!history.comparisons || !Array.isArray(history.comparisons)) {
      console.error('Geçersiz history şekli: { "comparisons": [ ... ] }');
      process.exit(1);
    }
  } catch (e) {
    console.error("History okunamadı:", absHist, String(e));
    process.exit(1);
  }
}

const withCoverage = history
  ? attachDatasetCoverageToComparison(baseComparison, history, thresholds)
  : undefined;
const comparisonJson = withCoverage ?? baseComparison;

console.log(JSON.stringify(comparisonJson, null, 2));
console.log("\n" + formatCalibrationComparison(baseComparison));

if (withCoverage) {
  console.log("\n" + formatCoverageGateCliSection(withCoverage.coverage));
} else {
  console.log(
    "\n=== DATASET COVERAGE ===\n(skipped — pass --history=<validation_history.json> to run coverage gate)\n",
  );
}

const baseDeployDecision = decideCalibrationWinner(baseComparison, thresholds);
let deployDecision = baseDeployDecision;
let coverageImpact: CalibrationCoverageImpact | undefined;
if (withCoverage) {
  deployDecision = applyReleaseDecisionWithCoverageGate(
    baseDeployDecision,
    withCoverage.coverage,
  );
  coverageImpact = computeCalibrationCoverageImpact(
    baseDeployDecision,
    deployDecision,
  );
}

console.log("\n" + formatCalibrationDecision(deployDecision, batchA, batchB));

const releaseGate = buildCalibrationReleaseGate(deployDecision, thresholds);
console.log("\n" + formatCalibrationReleaseGate(releaseGate, batchA, batchB));

const artifact = buildCalibrationComparisonArtifact({
  profileName: profileLabel,
  batchA,
  batchB,
  comparison: baseComparison,
  coverageGate: withCoverage?.coverage,
  coverageImpact,
  decision: deployDecision,
  releaseGate,
});

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const portalRoot = path.resolve(scriptDir, "..");
const artifactDir = path.join(portalRoot, "artifacts", "calibration");
fs.mkdirSync(artifactDir, { recursive: true });

const base = calibrationArtifactFilenameBase(batchA, batchB, profileLabel);
const jsonPath = path.join(artifactDir, `${base}.json`);
const mdPath = path.join(artifactDir, `${base}.md`);

fs.writeFileSync(jsonPath, JSON.stringify(artifact, null, 2), "utf8");
fs.writeFileSync(mdPath, formatCalibrationArtifactMarkdown(artifact), "utf8");

console.log("\nArtefakt (JSON): " + jsonPath);
console.log("Artefakt (Markdown): " + mdPath);

if (traceFlag) {
  const traceResult = traceCalibrationDecisionFlow(baseComparison, thresholds);
  console.log("\n" + JSON.stringify(traceResult, null, 2));
  console.log("\n" + formatCalibrationDecisionTrace(traceResult));
}

process.exit(releaseGate.exitCode);
