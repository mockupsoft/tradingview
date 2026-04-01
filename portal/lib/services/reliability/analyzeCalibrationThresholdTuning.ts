/**
 * Deterministik yorum kuralları (özet):
 * - totalComparisons < 3 → primaryFailureMode genelde "unclear"; overallAssessment çoğunlukla "mixed".
 * - FP+FN === 0 → "healthy", birincil mod "balanced".
 * - FN >= 2 ve FN >= FP×1.5 → "too_strict" (materyal FN ağırlığı).
 * - FP >= 2 ve FP >= FN×1.5 → "too_loose" (materyal FP ağırlığı).
 * - overallAccuracy >= 0.75 ve hata sayısı <= max(1, floor(n×0.2)) → "healthy".
 * - Aksi ve n >= 3 → "mixed".
 * - primaryFailureMode: FN > FP×1.25 ve FN>=2 → false_negative_heavy; simetrik FP tarafı.
 */
import type {
  CalibrationValidationPatterns,
  CalibrationValidationReport,
} from "./replayCalibrationDecisions";

export type OverallAssessment =
  | "healthy"
  | "too_strict"
  | "too_loose"
  | "mixed";

export type PrimaryFailureMode =
  | "false_negative_heavy"
  | "false_positive_heavy"
  | "balanced"
  | "unclear";

export type TuningSeverity = "high" | "medium" | "low";

export interface ThresholdHintDetail {
  currentProblem: string;
  direction: "loosen" | "tighten" | "keep";
  note: string;
}

export interface ThresholdHints {
  ge50RtoUBlock?: ThresholdHintDetail;
  globalUtoRBlock?: ThresholdHintDetail;
  symbolRiskBlocking?: ThresholdHintDetail;
  confidencePolicy?: ThresholdHintDetail;
}

export interface ThresholdTuningRecommendation {
  code: string;
  severity: TuningSeverity;
  title: string;
  rationale: string;
  suggestedChange: string;
  expectedEffect: string;
}

export interface CalibrationThresholdTuningAnalysis {
  overallAssessment: OverallAssessment;
  primaryFailureMode: PrimaryFailureMode;
  recommendations: ThresholdTuningRecommendation[];
  thresholdHints: ThresholdHints;
}

/** Bu sayının altında genel değerlendirme çoğunlukla "mixed" kalır. */
const MIN_N_FOR_CONFIDENT_ASSESSMENT = 3;
const FN_DOM_RATIO = 1.5;
const FP_DOM_RATIO = 1.5;

function sumBlocker(
  p: CalibrationValidationPatterns,
  keys: string[],
): number {
  let s = 0;
  for (const k of keys) {
    s += p.falseNegativeByPrimaryBlocker[k] ?? 0;
  }
  return s;
}

function maxWrongCategory(
  p: CalibrationValidationPatterns,
): string | null {
  let best: string | null = null;
  let max = 0;
  for (const [k, v] of Object.entries(p.wrongDecisionByPrimaryBlocker)) {
    if (v > max) {
      max = v;
      best = k;
    }
  }
  return max > 0 ? best : null;
}

/**
 * Validasyon raporundan deterministik eşik ayarı rehberi üretir (otomatik optimizasyon yok).
 */
export function analyzeCalibrationThresholdTuning(
  report: CalibrationValidationReport,
): CalibrationThresholdTuningAnalysis {
  const { metrics, patterns } = report;
  const n = metrics.totalComparisons;
  const FP = metrics.falsePositives;
  const FN = metrics.falseNegatives;
  const acc = metrics.overallAccuracy;
  const T = FP + FN;
  const m = metrics.avgConfidenceVsAccuracy;

  let primaryFailureMode: PrimaryFailureMode;
  if (n < 3) {
    primaryFailureMode = "unclear";
  } else if (T === 0) {
    primaryFailureMode = "balanced";
  } else if (FN >= 2 && FN > FP * 1.25) {
    primaryFailureMode = "false_negative_heavy";
  } else if (FP >= 2 && FP > FN * 1.25) {
    primaryFailureMode = "false_positive_heavy";
  } else {
    primaryFailureMode = "balanced";
  }

  let overallAssessment: OverallAssessment;
  if (n === 0) {
    overallAssessment = "mixed";
  } else if (T === 0) {
    overallAssessment = "healthy";
  } else if (n < MIN_N_FOR_CONFIDENT_ASSESSMENT) {
    overallAssessment = "mixed";
  } else if (FN >= 2 && FN >= FP * FN_DOM_RATIO) {
    overallAssessment = "too_strict";
  } else if (FP >= 2 && FP >= FN * FP_DOM_RATIO) {
    overallAssessment = "too_loose";
  } else if (acc >= 0.75 && T <= Math.max(1, Math.floor(n * 0.2))) {
    overallAssessment = "healthy";
  } else {
    overallAssessment = "mixed";
  }

  const fnGe50 = sumBlocker(patterns, ["ge50_r_to_u"]);
  const fnGlobal = sumBlocker(patterns, ["global_u_to_r"]);
  const fnSymbol = patterns.symbolFalseNegatives;
  const fnNoData = sumBlocker(patterns, ["no_data"]);
  const fnNoWinner = sumBlocker(patterns, ["no_winner"]);

  const recommendations: ThresholdTuningRecommendation[] = [];
  const thresholdHints: ThresholdHints = {};

  if (overallAssessment === "too_strict") {
    thresholdHints.ge50RtoUBlock = {
      currentProblem:
        fnGe50 > 0 || patterns.ge50FalseNegatives > 0
          ? "ge50 R→U eşiği çok sık deploy’u kesiyor (FN’de ge50 kaynaklı)."
          : "ge50 tarafında net FN sinyali yok; diğer bloklara bakın.",
      direction:
        fnGe50 > 0 || patterns.ge50FalseNegatives > 0 ? "loosen" : "keep",
      note:
        "Gevşetme: GE50_R_TO_U_BLOCK değerini küçük adımlarla düşürün veya ge50 n düşükken eşiği yumuşatın.",
    };
    thresholdHints.globalUtoRBlock = {
      currentProblem:
        fnGlobal > 0
          ? "Global U→R üst sınırı çok sıkı; iyi batch’ler bloklanıyor."
          : "Global U→R kaynaklı FN belirgin değil.",
      direction: fnGlobal > 0 ? "loosen" : "keep",
      note:
        fnGlobal > 0
          ? "GLOBAL_U_TO_R_BLOCK’u kontrollü artırın (FP riskini izleyin)."
          : "Şimdilik sabit tutun; FN’de global U→R belirginleşirse o zaman gevşetin.",
    };
    thresholdHints.symbolRiskBlocking = {
      currentProblem:
        fnSymbol >= 2
          ? "Sembol regresyon notu çok sık HOLD üretiyor."
          : "Sembol kaynaklı FN sınırlı.",
      direction: fnSymbol >= 2 ? "loosen" : "keep",
      note:
        "Tek sembol notunu bloktan çıkarıp uyarıya indirin; çoklu regresyonda bloklayın.",
    };
    thresholdHints.confidencePolicy = {
      currentProblem:
        m.avgConfidenceWhenWrong < m.avgConfidenceWhenCorrect
          ? "Yanlışta güven daha düşük; politika tutarlı."
          : "Düşük güvenliğe rağmen deploy’a yakın kararlar var.",
      direction:
        m.byLevel.low.n > 0 && m.byLevel.low.accuracy < 0.5
          ? "tighten"
          : "keep",
      note:
        "Düşük güvende otomatik HOLD veya ikinci onay katmanı ekleyin.",
    };

    if (fnGe50 > 0 || patterns.ge50FalseNegatives > 0) {
      recommendations.push({
        code: "GE50_BLOCK_LOOSEN",
        severity: "high",
        title: "ge50 R→U blok eşiğini gözden geçirin",
        rationale:
          "Yanlış kararların çoğu false negative; ge50 R→U eşiği iyi batch’leri kesiyor olabilir.",
        suggestedChange:
          "GE50_R_TO_U_BLOCK’u küçük adımlarla düşürün veya ge50 örneklem sayısına göre eşiği dinamikleştirin.",
        expectedEffect: "Daha fazla geçerli deploy önerisi; FP riskini metrikle izleyin.",
      });
    }
    if (fnSymbol >= 2) {
      recommendations.push({
        code: "SYMBOL_BLOCK_TO_WARN",
        severity: "high",
        title: "Sembol risk notunu tek başına blok olmaktan çıkarın",
        rationale:
          "Sembol bazlı risk notu çok sayıda gereksiz HOLD üretiyor.",
        suggestedChange:
          "Tek sembol kötüleşmesini uyarı seviyesine indirin; yalnızca çoklu regresyonda bloklayın.",
        expectedEffect: "FN azalır; sembol yoğun stratejilerde yanlış alarm azalır.",
      });
    }
    if (fnGlobal > 0) {
      recommendations.push({
        code: "GLOBAL_UTOR_LOOSEN",
        severity: "medium",
        title: "Global U→R üst sınırını kontrollü gevşetin",
        rationale:
          "Global U→R blokları deploy’u engelliyor; gerçek performansla uyumsuz olabilir.",
        suggestedChange:
          "GLOBAL_U_TO_R_BLOCK’u kademeli artırın veya rejim bazlı alt eşik tanımlayın.",
        expectedEffect: "Daha az ‘iyi batch’ kaçırma; FP için canlı izleme şart.",
      });
    }
    if (fnNoData > 0 || fnNoWinner > 0) {
      recommendations.push({
        code: "DATA_AND_WINNER_PATH",
        severity: "medium",
        title: "Veri ve kazanan seçimi tarafını güçlendirin",
        rationale:
          "Bazı hatalar telemetry veya betterBatchId=null kaynaklı; saf eşik değil.",
        suggestedChange:
          "Recompute kapsamını ve telemetry’yi artırın; karşılaştırma motorunu ayrı inceleyin.",
        expectedEffect: "Eşik öncesi girdi kalitesi artar.",
      });
    }
    if (recommendations.length === 0) {
      recommendations.push({
        code: "STRICT_GENERAL",
        severity: "medium",
        title: "Sistem şu an fazla sert görünüyor",
        rationale:
          "False negative ağırlığı var; bloklayıcı kurallar toplu olarak fazla temkinli.",
        suggestedChange:
          "Önce en sık tetiklenen blok kategorisini (rapordaki pattern) hedefleyin.",
        expectedEffect: "Deploy önerisi sayısı artar; FP’yi validation ile takip edin.",
      });
    }
  } else if (overallAssessment === "too_loose") {
    thresholdHints.ge50RtoUBlock = {
      currentProblem:
        "Deploy önerisi gereksiz yere çok; ge50 R→U üst sınırı gevşek olabilir.",
      direction: "tighten",
      note: "GE50_R_TO_U_BLOCK’u düşürün veya ge50 n için minimum şartı artırın.",
    };
    thresholdHints.globalUtoRBlock = {
      currentProblem: "Yanlış pozitiflerde global U→R ve FP riski artabilir.",
      direction: "tighten",
      note: "GLOBAL_U_TO_R_BLOCK’u düşürün (daha sıkı üst sınır).",
    };
    thresholdHints.symbolRiskBlocking = {
      currentProblem: "Sembol riski yeterince bloklamıyor olabilir.",
      direction: "tighten",
      note: "Çoklu sembol regresyonunda HOLD eşiğini sıkılaştırın.",
    };
    thresholdHints.confidencePolicy = {
      currentProblem:
        "Düşük güvenle deploy önerisi FP üretiyor olabilir.",
      direction: "tighten",
      note: "Yalnızca high/medium güvende otomatik deploy; low’da HOLD.",
    };
    recommendations.push({
      code: "TIGHTEN_DEPLOY_GATES",
      severity: "high",
      title: "Deploy kapılarını sıkılaştırın",
      rationale:
        "False positive ağırlığı var; sistem gereğinden gevşek.",
      suggestedChange:
        "ge50 ve global U→R eşiklerini sıkılaştırın; düşük güvende deploy’u kapatın.",
      expectedEffect: "Yanlış deploy önerisi azalır; kaçırılan iyi fırsatlar artabilir.",
    });
    if (patterns.falsePositivesBreakdown.wrongBatchRecommended > 0) {
      recommendations.push({
        code: "BATCH_DIRECTION_CHECK",
        severity: "medium",
        title: "Yanlış batch yönü",
        rationale:
          "Bazı FP’ler yanlış batch’e deploy önerisi; karşılaştırma yönü hatalı olabilir.",
        suggestedChange:
          "betterBatchId ile ek doğrulama (skor farkı eşiği) ekleyin.",
        expectedEffect: "Yanlış yönlü deploy önerisi azalır.",
      });
    }
  } else if (overallAssessment === "healthy") {
    thresholdHints.ge50RtoUBlock = {
      currentProblem: "Belirgin sapma yok.",
      direction: "keep",
      note: "İzlemeye devam; rejim değişiminde yeniden validation.",
    };
    thresholdHints.globalUtoRBlock = {
      currentProblem: "Belirgin sapma yok.",
      direction: "keep",
      note: "Aynı şekilde izleyin.",
    };
    thresholdHints.symbolRiskBlocking = {
      currentProblem: "Belirgin sapma yok.",
      direction: "keep",
      note: "Sembol notu politikası mevcut haliyle sürdürülebilir.",
    };
    thresholdHints.confidencePolicy = {
      currentProblem: "Dengeli görünüyor.",
      direction: "keep",
      note: "Güven seviyesi dağılımını periyodik kontrol edin.",
    };
    recommendations.push({
      code: "MONITOR",
      severity: "low",
      title: "Mevcut eşikler izleme modunda tutulabilir",
      rationale: "Hata oranı düşük veya hata yok; köklü değişiklik gerekmiyor.",
      suggestedChange: "Yeni veri geldikçe validation’ı tekrarlayın.",
      expectedEffect: "Sapma oluşursa erken tespit.",
    });
  } else {
    thresholdHints.ge50RtoUBlock = {
      currentProblem:
        "Örneklem veya hata dağılımı karışık; tek net sinyal yok.",
      direction: "keep",
      note: maxWrongCategory(patterns)
        ? `En çok görülen yanlış kategori: ${maxWrongCategory(patterns)}.`
        : "Daha fazla etiketli karşılaştırma ekleyin.",
    };
    thresholdHints.globalUtoRBlock = {
      currentProblem: "Karışık sinyal.",
      direction: "keep",
      note: "FP ve FN birlikte anlamlı; önce örneklem büyütün.",
    };
    thresholdHints.symbolRiskBlocking = {
      currentProblem: "Karışık sinyal.",
      direction: "keep",
      note: "Sembol FN/FP sayılarını ayrı ayrı izleyin.",
    };
    thresholdHints.confidencePolicy = {
      currentProblem: "Güven dağılımı net karar için yetersiz olabilir.",
      direction: "keep",
      note: "Seviye bazlı doğruluk tablosunu geniş örnekleme ile okuyun.",
    };
    recommendations.push({
      code: "MORE_DATA_OR_SPLIT",
      severity: "low",
      title: "Karışık desen: önce veri veya segmentasyon",
      rationale:
        "FP ve FN dengeli veya örneklem küçük; otomatik eşik yönü belirsiz.",
      suggestedChange:
        "Daha fazla hindsight etiketi veya rejim/sembol bazlı alt raporlar.",
      expectedEffect: "Sonraki turda too_strict / too_loose ayrımı netleşir.",
    });
  }

  return {
    overallAssessment,
    primaryFailureMode,
    recommendations,
    thresholdHints,
  };
}
