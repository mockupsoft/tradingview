/**
 * Üretim kapsamı uncertainty yorumlama: HL birincil, SW ikincil, havuz üçüncül.
 * Eşik değişmez; SW üretim kapsamında kalır, ağırlık HL’ye verilir.
 */

export const DOMINANT_UNCERTAINTY_SIGNAL = "HL" as const;
export const SUPPORTING_UNCERTAINTY_SIGNAL = "SW" as const;

export interface UncertaintyInterpretationPolicy {
  /** HL ne zaman güveni güçlü sürebilir */
  whenHlDrivesConfidenceStrongly: string;
  /** SW ne zaman güveni destekleyebilir */
  whenSwSupportsConfidence: string;
  /** SW ne zaman yalnızca bilgilendirici */
  whenSwInformationalOnly: string;
  /** Raporlama / özet ağırlık sırası */
  reportingWeightOrder: readonly ["HL_primary", "SW_secondary", "pooled_tertiary"];
}

export const interpretationPolicy: UncertaintyInterpretationPolicy = {
  whenHlDrivesConfidenceStrongly:
    "HL karşılaştırması (high vs low gated match) Wilson+örneklem altında likely real ise ve ileri pencere yönü ile uyumlu ise operasyonel güven yükseltmeye HL öncelikle izin verilir.",
  whenSwSupportsConfidence:
    "SW (STRONG vs WARNING) likely real ve yeterli örneklemle (yorum katmanında küçük örnek uyarısı yoksa) HL ile aynı yönde ise güveni ikincil olarak destekler; HL ile çelişirse SW’yi hafif düşürücü sinyal olarak kullan, baskıcı yapma.",
  whenSwInformationalOnly:
    "SW uncertain / CI örtüşmesi ağırlıklı, very uncertain, veya likely-real örneklem seyrek (uyarı tetiklenmiş) ise SW yalnızca yapısal bağlam ve tanı amaçlıdır; güven kararını SW aggregate oranına bağlama.",
  reportingWeightOrder: ["HL_primary", "SW_secondary", "pooled_tertiary"],
};

export interface UncertaintyOperatorRule {
  id: string;
  condition: string;
  action: string;
}

export const operatorRules: UncertaintyOperatorRule[] = [
  {
    id: "HL_LIKELY_REAL_POSITIVE",
    condition:
      "HL proportion karşılaştırması likely real ve ileri pencere outcome HL lehine (pozitif, zararlı eşik altında)",
    action:
      "Operasyonel özet ve güven ifadelerinde HL’yi öne al; güçlü güven diline izin ver (mevcut eşikler çerçevesinde).",
  },
  {
    id: "SW_DISAGREE_OVERLAP_ONLY",
    condition:
      "SW ile HL çelişiyor ve SW tarafı yalnızca uncertain veya overlap-ağırlıklı (likely real değil veya örneklem uyarılı)",
    action:
      "SW çelişkisini hafiflet; HL kararını değiştirmek için SW’ye aşırı ağırlık verme.",
  },
  {
    id: "SW_LIKELY_REAL_SPARSE",
    condition:
      "swLikelyRealCount küçük veya swLikelyRealSampleWarning dolu",
    action:
      "SW üzerinden kesin veya güçlü sonuç çıkarma; yalnızca bilgilendirici cümle ve uyarı metni kullan.",
  },
  {
    id: "WEIGHT_ORDER",
    condition: "Her zaman",
    action:
      "Özet sırası: önce HL bölümü, sonra SW (uyarı ve aggregate etiketiyle), en son pooled; karar metninde pooled’u HL ile çelişecek şekilde tek başına kullanma.",
  },
];

export const oneLineReason =
  "Operational confidence follows HL first; SW adds structure when stable, otherwise stays informational so sparse or noisy STRONG/WARNING rows do not override high–low evidence.";

/**
 * Release gate özetine eklenecek kısa operatör metni (HL birincil, SW ikincil, havuz üçüncül).
 * Geçmiş üzerinde ayrı uncertainty raporu üretilmemiş olsa da karar dilini sabitler.
 */
export function getReleaseGateUncertaintyInterpretationBlockTr(): string {
  return [
    "Uncertainty (üretim kapsamı): HL (high↔low güven) birincil operasyonel sinyal; SW (STRONG↔WARNING) yapısal/destekleyici; SW+HL havuzu yalnızca üçüncül özet.",
    "HL likely-real ve ileri yön pozitif uyumluysa güven dilini güçlendirebilirsiniz.",
    "SW HL ile çelişiyor ama SW yalnızca uncertain/overlap ağırlıklıysa SW ile HL’yi geçersiz saymayın.",
    "SW likely-real örneklem düşükse SW üzerinden kesin iddia etmeyin; gated confidence ve HL önceliklidir.",
  ].join("\n");
}

/** validate-calibration / rapor JSON’u için sabit blok */
export function getUncertaintyInterpretationSummary(): {
  interpretationPolicy: UncertaintyInterpretationPolicy;
  operatorRules: UncertaintyOperatorRule[];
  dominantSignal: typeof DOMINANT_UNCERTAINTY_SIGNAL;
  supportingSignal: typeof SUPPORTING_UNCERTAINTY_SIGNAL;
  oneLineReason: string;
} {
  return {
    interpretationPolicy,
    operatorRules,
    dominantSignal: DOMINANT_UNCERTAINTY_SIGNAL,
    supportingSignal: SUPPORTING_UNCERTAINTY_SIGNAL,
    oneLineReason,
  };
}
