/**
 * Örnek: önceden kaydedilmiş CalibrationValidationReport JSON ile eşik analizini gösterir.
 * Kullanım: npm run print:threshold-tuning -- data/threshold-tuning-report-too-strict.json
 */
import fs from "node:fs";
import path from "node:path";

import { analyzeCalibrationThresholdTuning } from "../lib/services/reliability/analyzeCalibrationThresholdTuning";
import { formatCalibrationThresholdTuningAnalysis } from "../lib/services/reliability/formatCalibrationThresholdTuningAnalysis";
import type { CalibrationValidationReport } from "../lib/services/reliability/replayCalibrationDecisions";

const fileArg = process.argv[2];
if (!fileArg?.trim()) {
  console.error(
    "Kullanım: npm run print:threshold-tuning -- <report.json>",
  );
  process.exit(1);
}

const raw = fs.readFileSync(path.resolve(fileArg), "utf8");
const report = JSON.parse(raw) as CalibrationValidationReport;
const tuning = analyzeCalibrationThresholdTuning(report);

console.log(JSON.stringify(tuning, null, 2));
console.log("\n" + formatCalibrationThresholdTuningAnalysis(tuning));
