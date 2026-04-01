"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type CompareRow = {
  key: string;
  label: string;
  a: string | number;
  b: string | number;
  delta?: string;
};

type CompareApiOk = {
  ok: boolean;
  rows: CompareRow[];
};

type RunRow = {
  id: string;
  createdAt: number;
  symbol: string;
  strategyName: string;
  status: string;
  metrics: { netReturnPct: number; totalTrades: number } | null;
};

export default function ComparePage() {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [result, setResult] = useState<CompareApiOk | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch("/api/runs")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs ?? []))
      .catch(() => setRuns([]));
  }, []);

  async function compare() {
    setErr(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
      const data = (await res.json()) as CompareApiOk | { error?: string };
      if (!res.ok) {
        setErr(JSON.stringify(data, null, 2));
        return;
      }
      if ("rows" in data && data.rows) {
        setResult(data as CompareApiOk);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Koşu karşılaştırma (A/B)</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Yalnızca aynı <code className="text-zinc-300">data_snapshot_id</code>{" "}
          (aynı OHLCV hash) üzerindeki iki koşu anlamlı şekilde kıyaslanır.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-xs text-zinc-500">Koşu A</label>
          <select
            className="mt-1 min-w-[240px] rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm"
            value={a}
            onChange={(e) => setA(e.target.value)}
          >
            <option value="">— seç —</option>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.symbol} · {r.strategyName} · {r.id.slice(0, 8)}…
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-zinc-500">Koşu B</label>
          <select
            className="mt-1 min-w-[240px] rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm"
            value={b}
            onChange={(e) => setB(e.target.value)}
          >
            <option value="">— seç —</option>
            {runs.map((r) => (
              <option key={`b-${r.id}`} value={r.id}>
                {r.symbol} · {r.strategyName} · {r.id.slice(0, 8)}…
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={compare}
          disabled={loading || !a || !b}
          className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {loading ? "…" : "Karşılaştır"}
        </button>
        <Link href="/runs/new" className="text-sm text-sky-400 hover:underline">
          Yeni retest
        </Link>
      </div>

      {err && (
        <pre className="overflow-x-auto rounded border border-red-900/50 bg-red-950/40 p-4 text-xs text-red-200">
          {err}
        </pre>
      )}

      {result && (
        <div className="overflow-x-auto rounded-lg border border-zinc-800">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-900/50">
                <th className="p-3">Metrik</th>
                <th className="p-3">A</th>
                <th className="p-3">B</th>
                <th className="p-3">Δ (B−A)</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={row.key} className="border-b border-zinc-800/80">
                  <td className="p-3 text-zinc-400">{row.label}</td>
                  <td className="p-3 font-mono">{String(row.a)}</td>
                  <td className="p-3 font-mono">{String(row.b)}</td>
                  <td className="p-3 font-mono text-amber-400/90">
                    {row.delta ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
