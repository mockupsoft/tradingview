import Link from "next/link";

export default function ParityDocsPage() {
  return (
    <article className="prose prose-invert prose-sm max-w-3xl prose-headings:text-zinc-100 prose-p:text-zinc-400 prose-li:text-zinc-400 prose-strong:text-zinc-200">
      <h1>TradingView parity prosedürü</h1>
      <p>
        Bu platformdaki motor{" "}
        <strong>TradingView Pine ile aynı değildir</strong> — özellikle{" "}
        <code>simple_ema_v1</code> referans stratejisidir. Parity, sizin
        dışa aktardığınız TV verisi ile manuel veya script ile doğrulanır.
      </p>
      <h2>Tolerans önerisi (başlangıç)</h2>
      <ul>
        <li>
          Aynı sembol, aynı 1H aralık, UTC hizalı mumlar (Binance vs TV kaynak
          farkı olabilir).
        </li>
        <li>
          İşlem sayısı: <strong>±1</strong> veya tam eşleşme (kaynak farkına göre
          ayarlayın).
        </li>
        <li>
          Net PnL %: kaynak uyuşmazlığı için <strong>±0.5% — 2%</strong> bandı
          (komisyon/slippage model farkından).
        </li>
        <li>
          Parity &quot;başarısız&quot; ise sonuçları canlıya taşımayın; önce
          veri ve motor varsayımlarını dokümante edin.
        </li>
      </ul>
      <h2>Reprodüksiyon</h2>
      <p>
        Her koşu <code>manifest_json</code> içinde{" "}
        <code>engineVersion</code>, <code>dataHash</code>,{" "}
        <code>configHash</code> taşır. Aynı üçlü ile aynı sonuç beklenir
        (deterministik motor).
      </p>
      <h2>Script</h2>
      <p>
        Repo kökünde <code>portal/scripts/parity-diff.mjs</code> — iki JSON
        metrik dosyasını kıyaslamak için örnek.
      </p>
      <p>
        <Link href="/" className="text-sky-400 no-underline hover:underline">
          ← Ana sayfa
        </Link>
      </p>
    </article>
  );
}
