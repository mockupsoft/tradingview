"use client";

import { TradingViewChart } from "@/components/TradingViewChart";
import { DEFAULT_TV_SYMBOL } from "@/lib/constants";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

export default function NewRunPage() {
  const router = useRouter();
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [strict, setStrict] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const tvSymbol = useMemo(() => {
    const s = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return `BINANCE:${s}`;
  }, [symbol]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: symbol.toUpperCase(),
          strategyName: "APEX_v16",
          engine: "apex_v16",
          strictDataQuality: strict,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(
          typeof data === "object" && data && "error" in data
            ? JSON.stringify(data, null, 2)
            : "İstek başarısız",
        );
        return;
      }
      router.push(`/runs/${data.runId}`);
    } catch (c) {
      setErr(c instanceof Error ? c.message : String(c));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-semibold">Yeni retest</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Binance spot USDT çifti (ör. BTCUSDT). Son ~30 gün, 1H mum, UTC.
          Motor: <code className="text-zinc-300">apex_v16</code> — Pine APEX
          v16.1 portu (HTF 4H + CE + kademeli çıkış; TV ile %100 aynı değildir).
        </p>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <form onSubmit={onSubmit} className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-zinc-300">
              Sembol
            </label>
            <input
              className="mt-1 w-full rounded border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-sm"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="BTCUSDT"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-400">
            <input
              type="checkbox"
              checked={strict}
              onChange={(e) => setStrict(e.target.checked)}
            />
            Veri kalitesi hatalarında koşuyu durdur (strict)
          </label>
          {err && (
            <pre className="overflow-x-auto rounded border border-red-900/50 bg-red-950/40 p-3 text-xs text-red-200">
              {err}
            </pre>
          )}
          <div className="flex gap-4">
            <button
              type="submit"
              disabled={loading}
              className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {loading ? "Çalışıyor…" : "Retest çalıştır"}
            </button>
            <Link
              href="/"
              className="rounded border border-zinc-700 px-4 py-2 text-sm text-zinc-400 hover:border-zinc-500"
            >
              İptal
            </Link>
          </div>
        </form>

        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
            TradingView (görsel)
          </p>
          <TradingViewChart symbol={tvSymbol || DEFAULT_TV_SYMBOL} interval="60" />
        </div>
      </div>
    </div>
  );
}
