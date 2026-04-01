import type { Metrics, TradeRecord } from "./types";

/** Rule-based insights only — no LLM. Safe to run on any completed run. */
export function buildInsights(params: {
  metrics: Metrics;
  trades: TradeRecord[];
  barCount: number;
  symbol: string;
}) {
  const { metrics, barCount, symbol } = params;
  const flags: string[] = [];
  const notes: string[] = [];

  if (metrics.totalTrades < 5) {
    flags.push("low_sample_trades");
    notes.push(
      "İşlem sayısı düşük; metrikler istatistiksel olarak zayıf.",
    );
  }
  if (barCount < 200) {
    flags.push("short_history");
    notes.push("Bar sayısı kısa; rejim çeşitliliği sınırlı olabilir.");
  }
  if (metrics.profitFactor > 3 && metrics.totalTrades < 15) {
    flags.push("possible_overfitting_high_pf");
    notes.push(
      "Yüksek profit factor ve düşük işlem sayısı — parametre şansına bağlı olabilir.",
    );
  }
  if (metrics.maxDrawdownPct > 25) {
    flags.push("elevated_drawdown");
    notes.push("Max drawdown yüksek; pozisyon boyutu veya seri zarar riski değerlendirilmeli.");
  }
  if (metrics.winRate > 0.65 && metrics.avgLoss > metrics.avgWin * 1.2) {
    flags.push("asymmetric_risk_reward");
    notes.push(
      "Kazanma oranı yüksekken ortalama kayıp kazanma eğiliminden büyük — tail risk.",
    );
  }

  const summaryParts = [
    `${symbol}: ${metrics.totalTrades} işlem, net ${metrics.netReturnPct.toFixed(2)}%, PF ${metrics.profitFactor.toFixed(2)}, MDD ${metrics.maxDrawdownPct.toFixed(2)}%.`,
  ];
  if (flags.length === 0) {
    summaryParts.push("Belirgin kural tabanlı uyarı yok.");
  }

  return {
    summary: summaryParts.join(" "),
    flags,
    notes,
    regime: {
      symbol,
      barCount,
      note: "Rejim etiketleme (volatilite tertili) motor v2+ için ayrı hesaplanır.",
    },
  };
}
