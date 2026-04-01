/**
 * Release kararı (deploy / hold / reject) için tek kaynak eşik yapılandırması.
 * Profiller yan yana test için; varsayılan davranış `default` ile aynı kalır.
 */

export interface CalibrationDecisionThresholds {
  /** ge50 segmentinde blok için minimum örneklem (n) */
  ge50MinNForBlocking: number;
  /** Kazanan batch ge50 R→U bu oranın üstündeyse blok riski */
  ge50RtoUBlockRatio: number;
  /** Kazanan batch global U→R bu oranın üstündeyse FP riski blokları */
  globalUtoRBlockRatio: number;
  /**
   * Bu sayıda ve üzeri "Sembol notu" satırı → ek konsantrasyon riski mesajı
   */
  symbolRiskConcentrationCount: number;

  deployHighMinWinnerConfidence: number;
  deployMediumMaxGe50RtoURatio: number;
  deployLowMaxWinnerConfidence: number;
  deployLowWhenSymbolRiskNotesNonEmpty: boolean;

  lowConfidenceAutoHoldEnabled: boolean;

  gatePassExitCode: number;
  gateSoftFailExitCode: number;
  gateHardFailExitCode: number;
}

export type CalibrationThresholdProfileName =
  | "default"
  | "conservative"
  | "aggressive";

const BASE_DEFAULT: CalibrationDecisionThresholds = {
  ge50MinNForBlocking: 5,
  ge50RtoUBlockRatio: 0.08,
  globalUtoRBlockRatio: 0.28,
  symbolRiskConcentrationCount: 2,

  deployHighMinWinnerConfidence: 70,
  deployMediumMaxGe50RtoURatio: 0.05,
  deployLowMaxWinnerConfidence: 45,
  deployLowWhenSymbolRiskNotesNonEmpty: true,

  lowConfidenceAutoHoldEnabled: false,

  gatePassExitCode: 0,
  gateSoftFailExitCode: 20,
  gateHardFailExitCode: 30,
};

/** Daha az deploy: ge50/global daha sıkı, güven eşikleri yukarı */
const CONSERVATIVE: CalibrationDecisionThresholds = {
  ...BASE_DEFAULT,
  ge50RtoUBlockRatio: 0.06,
  globalUtoRBlockRatio: 0.22,
  symbolRiskConcentrationCount: 1,
  deployHighMinWinnerConfidence: 78,
  deployMediumMaxGe50RtoURatio: 0.04,
  deployLowMaxWinnerConfidence: 52,
};

/** Daha fazla deploy: ge50/global daha gevşek, güven eşikleri aşağı */
const AGGRESSIVE: CalibrationDecisionThresholds = {
  ...BASE_DEFAULT,
  ge50RtoUBlockRatio: 0.1,
  globalUtoRBlockRatio: 0.32,
  symbolRiskConcentrationCount: 3,
  deployHighMinWinnerConfidence: 62,
  deployMediumMaxGe50RtoURatio: 0.06,
  deployLowMaxWinnerConfidence: 38,
};

export const CALIBRATION_THRESHOLD_PROFILES: Record<
  CalibrationThresholdProfileName,
  CalibrationDecisionThresholds
> = {
  default: { ...BASE_DEFAULT },
  conservative: CONSERVATIVE,
  aggressive: AGGRESSIVE,
};

/** Geriye dönük uyumluluk: `default` profili ile aynı nesne referansı */
export const DEFAULT_CALIBRATION_DECISION_THRESHOLDS: CalibrationDecisionThresholds =
  CALIBRATION_THRESHOLD_PROFILES.default;

export function isCalibrationThresholdProfileName(
  s: string,
): s is CalibrationThresholdProfileName {
  return s === "default" || s === "conservative" || s === "aggressive";
}

/**
 * İsimli profili döndürür. `undefined` veya boş → `default`.
 * Bilinmeyen isim → hata fırlatır.
 */
export function getCalibrationThresholdProfile(
  name?: string,
): CalibrationDecisionThresholds {
  const key = (name?.trim() || "default") as string;
  if (!isCalibrationThresholdProfileName(key)) {
    throw new Error(
      `Bilinmeyen threshold profili: "${name ?? ""}". Geçerli: default, conservative, aggressive`,
    );
  }
  return CALIBRATION_THRESHOLD_PROFILES[key];
}

/**
 * İnsan okuması için aktif eşik özeti (Türkçe).
 */
export function formatCalibrationDecisionThresholds(
  thresholds: CalibrationDecisionThresholds,
): string {
  const pct = (r: number) => (r * 100).toFixed(0);
  const lines: string[] = [];
  lines.push("=== Aktif calibration decision thresholds ===");
  lines.push(`- ge50 blok için minimum n: ${thresholds.ge50MinNForBlocking}`);
  lines.push(`- ge50 R→U blok oranı: %${pct(thresholds.ge50RtoUBlockRatio)}`);
  lines.push(
    `- global U→R blok oranı: %${pct(thresholds.globalUtoRBlockRatio)}`,
  );
  lines.push(
    `- sembol risk yoğunlaşma sayısı: ${thresholds.symbolRiskConcentrationCount}`,
  );
  lines.push(
    `- deploy güven eşikleri: yüksek ≥${thresholds.deployHighMinWinnerConfidence} motor; ge50 R→U >%${pct(thresholds.deployMediumMaxGe50RtoURatio)} veya güven <${thresholds.deployHighMinWinnerConfidence} → orta; güven <${thresholds.deployLowMaxWinnerConfidence}${thresholds.deployLowWhenSymbolRiskNotesNonEmpty ? " veya sembol notu" : ""} → düşük`,
  );
  lines.push(
    `- düşük güven otomatik hold: ${thresholds.lowConfidenceAutoHoldEnabled ? "açık" : "kapalı"}`,
  );
  lines.push(
    `- gate exit kodları: PASS ${thresholds.gatePassExitCode}, SOFT_FAIL ${thresholds.gateSoftFailExitCode}, HARD_FAIL ${thresholds.gateHardFailExitCode}`,
  );
  return lines.join("\n");
}
