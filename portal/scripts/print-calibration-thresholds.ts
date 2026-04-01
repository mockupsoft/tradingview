/**
 * Aktif calibration release eşiklerini Türkçe özet olarak yazdırır.
 * Kullanım: npm run print:calibration-thresholds [--profile=conservative]
 */
import {
  formatCalibrationDecisionThresholds,
  getCalibrationThresholdProfile,
} from "../lib/services/reliability/calibrationDecisionThresholds";

let profileArg: string | undefined;
for (const a of process.argv.slice(2)) {
  if (a.startsWith("--profile=")) {
    profileArg = a.slice("--profile=".length).trim();
  }
}

const thresholds = getCalibrationThresholdProfile(profileArg);
const label = profileArg?.trim() || "default";

console.log(`Aktif threshold profili: ${label}`);
console.log("");
console.log(formatCalibrationDecisionThresholds(thresholds));
