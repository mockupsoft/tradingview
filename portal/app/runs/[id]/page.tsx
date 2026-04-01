import Link from "next/link";
import { TradingViewChart } from "@/components/TradingViewChart";
import {
  getDataSnapshotById,
  getLatestParityForRun,
  getRejectionAnalysisByRunId,
  getRunAnalysisByRunId,
  getRunById,
} from "@/lib/db";
import { buildInsights } from "@/lib/insights";
import { computeAndPersistRunIntelligence } from "@/lib/run-intelligence";
import type {
  RejectionAnalysisResult,
  RunAnalysisResult,
} from "@/lib/services/analysis/types";
import type { Metrics, TradeRecord } from "@/lib/types";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const row = getRunById(id);
  if (!row) notFound();

  const manifest = JSON.parse(row.manifest_json);
  const metrics = row.metrics_json
    ? (JSON.parse(row.metrics_json) as Metrics)
    : null;
  const trades = row.trades_json
    ? (JSON.parse(row.trades_json) as TradeRecord[])
    : [];
  const rejected = row.rejected_signals_json
    ? JSON.parse(row.rejected_signals_json)
    : [];
  const snap = getDataSnapshotById(row.data_snapshot_id);
  const barCount = snap?.candles1h.length ?? 0;

  let runAnalysisRow = getRunAnalysisByRunId(id);
  let rejRow = getRejectionAnalysisByRunId(id);
  if (row.status === "ok" && (!runAnalysisRow || !rejRow)) {
    computeAndPersistRunIntelligence(id);
    runAnalysisRow = getRunAnalysisByRunId(id);
    rejRow = getRejectionAnalysisByRunId(id);
  }
  const runAnalysis = runAnalysisRow
    ? (JSON.parse(runAnalysisRow.analysis_json) as RunAnalysisResult)
    : null;
  const rejectionAnalysis = rejRow
    ? (JSON.parse(rejRow.analysis_json) as RejectionAnalysisResult)
    : null;

  const reliability = runAnalysis?.reliability;
  const metricsBlocked =
    reliability?.blockedMetrics.includes("metricsEcho") ?? false;
  const metricsVisible =
    Boolean(metrics) &&
    row.status === "ok" &&
    (!reliability || !metricsBlocked);

  const insights =
    metrics && row.status === "ok" && metricsVisible
      ? buildInsights({
          metrics,
          trades,
          barCount,
          symbol: row.symbol,
        })
      : null;

  const parityRow = getLatestParityForRun(id);
  const parityResult = parityRow
    ? (JSON.parse(parityRow.result_json) as {
        status: string;
        tradeCountDiff: number;
        pnlDiff: number;
      })
    : null;

  const tvSymbol = `BINANCE:${row.symbol}`;

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Koşu detayı</h1>
          <p className="mt-1 font-mono text-xs text-zinc-500">{row.id}</p>
        </div>
        <Link
          href="/compare"
          className="text-sm text-sky-400 hover:underline"
        >
          Karşılaştırmaya git
        </Link>
      </div>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
          <h2 className="text-sm font-medium text-zinc-300">Manifest</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-zinc-500">Motor</dt>
            <dd className="font-mono">{row.engine_version}</dd>
            <dt className="text-zinc-500">Sembol</dt>
            <dd>{row.symbol}</dd>
            <dt className="text-zinc-500">data_hash</dt>
            <dd className="break-all font-mono text-xs">{manifest.dataHash}</dd>
            <dt className="text-zinc-500">config_hash</dt>
            <dd className="break-all font-mono text-xs">{manifest.configHash}</dd>
            <dt className="text-zinc-500">Durum</dt>
            <dd>{row.status}</dd>
          </dl>
        </div>
        {metricsVisible && metrics && (
          <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
            <h2 className="text-sm font-medium text-zinc-300">Metrikler</h2>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-zinc-500">Net getiri</dt>
                <dd className="font-mono text-lg">
                  {metrics.netReturnPct.toFixed(2)}%
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">İşlem</dt>
                <dd className="font-mono text-lg">{metrics.totalTrades}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">PF</dt>
                <dd className="font-mono text-lg">
                  {metrics.profitFactor.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Max DD</dt>
                <dd className="font-mono text-lg">
                  {metrics.maxDrawdownPct.toFixed(2)}%
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Kazanma</dt>
                <dd className="font-mono text-lg">
                  {(metrics.winRate * 100).toFixed(1)}%
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Ort. bar</dt>
                <dd className="font-mono text-lg">
                  {metrics.avgHoldBars.toFixed(1)}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </section>

      {runAnalysis && (
        <section className="space-y-4 rounded-lg border border-emerald-900/40 bg-emerald-950/15 p-4">
          <h2 className="text-sm font-medium text-emerald-200/90">
            Strateji analizi (deterministik)
          </h2>
          {runAnalysis.reliability && (
            <div
              className={
                runAnalysis.reliability.isReliable
                  ? "rounded border border-emerald-800/60 bg-emerald-950/40 px-3 py-2 text-sm"
                  : "rounded border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-sm"
              }
            >
              <p className="font-medium text-zinc-200">
                Güvenilirlik:{" "}
                <span className="font-mono">
                  {runAnalysis.reliability.isReliable ? "OK" : "DÜŞÜK"} · skor{" "}
                  {runAnalysis.reliability.score}
                </span>
              </p>
              {runAnalysis.reliability.flags.length > 0 && (
                <ul className="mt-2 list-inside list-disc font-mono text-xs text-zinc-400">
                  {runAnalysis.reliability.flags.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {(runAnalysis.consistencyScore !== null ||
            runAnalysis.summary ||
            runAnalysis.riskProfile) && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {runAnalysis.consistencyScore !== null && (
                <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3">
                  <p className="text-xs text-zinc-500">Tutarlılık skoru</p>
                  <p className="font-mono text-xl text-zinc-100">
                    {runAnalysis.consistencyScore.toFixed(3)}
                  </p>
                </div>
              )}
              {runAnalysis.summary && (
                <>
                  <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3">
                    <p className="text-xs text-zinc-500">Long / net PnL</p>
                    <p className="font-mono text-sm text-zinc-200">
                      {runAnalysis.summary.long.trades} işlem ·{" "}
                      {runAnalysis.summary.long.netPnl.toFixed(4)}
                    </p>
                  </div>
                  <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3">
                    <p className="text-xs text-zinc-500">Short / net PnL</p>
                    <p className="font-mono text-sm text-zinc-200">
                      {runAnalysis.summary.short.trades} işlem ·{" "}
                      {runAnalysis.summary.short.netPnl.toFixed(4)}
                    </p>
                  </div>
                </>
              )}
              {runAnalysis.riskProfile && (
                <div className="rounded border border-zinc-800 bg-zinc-950/60 p-3">
                  <p className="text-xs text-zinc-500">DD kümeleri</p>
                  <p className="font-mono text-xs text-zinc-300">
                    {runAnalysis.riskProfile.drawdownClusters.count} küme · max{" "}
                    {runAnalysis.riskProfile.drawdownClusters.maxDepthPct.toFixed(
                      1,
                    )}
                    %
                  </p>
                </div>
              )}
            </div>
          )}
          {runAnalysis.regimeBreakdown && (
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
                Rejim (türetilmiş)
              </h3>
              <div className="overflow-x-auto rounded border border-zinc-800">
                <table className="w-full min-w-[480px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-zinc-900/50">
                      <th className="p-2">Rejim</th>
                      <th className="p-2">İşlem</th>
                      <th className="p-2">Net PnL</th>
                      <th className="p-2">WR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      Object.entries(runAnalysis.regimeBreakdown) as [
                        string,
                        { trades: number; netPnl: number; winRate: number },
                      ][]
                    ).map(([k, v]) => (
                      <tr key={k} className="border-b border-zinc-800/80">
                        <td className="p-2 font-mono">{k}</td>
                        <td className="p-2">{v.trades}</td>
                        <td className="p-2 font-mono">{v.netPnl.toFixed(4)}</td>
                        <td className="p-2">{(v.winRate * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {parityResult && (
        <section className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-700 bg-zinc-900/50 px-4 py-3">
          <span className="text-sm text-zinc-400">TV parity</span>
          <span
            className={
              parityResult.status === "PASS"
                ? "rounded bg-emerald-900/50 px-2 py-0.5 font-mono text-sm text-emerald-300"
                : "rounded bg-red-900/50 px-2 py-0.5 font-mono text-sm text-red-300"
            }
          >
            {parityResult.status}
          </span>
          <span className="font-mono text-xs text-zinc-500">
            Δişlem {parityResult.tradeCountDiff} · ΔPnL% {parityResult.pnlDiff.toFixed(3)}
          </span>
        </section>
      )}

      {rejectionAnalysis && rejectionAnalysis.filterStats.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-zinc-300">
            Ret analizi (forward {rejectionAnalysis.horizonBars} bar)
          </h2>
          <div className="overflow-x-auto rounded-lg border border-zinc-800">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/50">
                  <th className="p-2">Filtre / kod</th>
                  <th className="p-2">Engellenen</th>
                  <th className="p-2">Kârlı kaçırılan</th>
                  <th className="p-2">Zararlı engellenen</th>
                  <th className="p-2">Skor</th>
                </tr>
              </thead>
              <tbody>
                {rejectionAnalysis.filterStats.map((f) => (
                  <tr key={f.filter} className="border-b border-zinc-800/80">
                    <td className="p-2 font-mono">{f.filter}</td>
                    <td className="p-2">{f.blockedTrades}</td>
                    <td className="p-2 text-amber-400">{f.profitableBlocked}</td>
                    <td className="p-2 text-emerald-400">{f.harmfulBlocked}</td>
                    <td className="p-2 font-mono">{f.score.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {insights && (
        <section className="rounded-lg border border-amber-900/40 bg-amber-950/20 p-4">
          <h2 className="text-sm font-medium text-amber-200/90">
            Kural tabanlı içgörü (AI değil)
          </h2>
          <p className="mt-2 text-sm text-zinc-300">{insights.summary}</p>
          {insights.notes.length > 0 && (
            <ul className="mt-3 list-inside list-disc text-sm text-zinc-400">
              {insights.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400">
          TradingView — bağlam (strateji burada çalışmaz)
        </h2>
        <TradingViewChart symbol={tvSymbol} interval="60" />
      </section>

      {trades.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-medium text-zinc-300">
            İşlemler ({trades.length})
          </h2>
          <div className="overflow-x-auto rounded-lg border border-zinc-800">
            <table className="w-full min-w-[800px] text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/50">
                  <th className="p-2">Yön</th>
                  <th className="p-2">Giriş (UTC)</th>
                  <th className="p-2">Çıkış</th>
                  <th className="p-2">Net PnL</th>
                  <th className="p-2">Sebep</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((t) => (
                  <tr key={t.id} className="border-b border-zinc-800/80">
                    <td className="p-2">{t.side}</td>
                    <td className="p-2 font-mono">
                      {new Date(t.entryTime).toISOString()}
                    </td>
                    <td className="p-2 font-mono">
                      {new Date(t.exitTime).toISOString()}
                    </td>
                    <td
                      className={`p-2 font-mono ${
                        t.netPnl >= 0 ? "text-emerald-400" : "text-red-400"
                      }`}
                    >
                      {t.netPnl.toFixed(4)}
                    </td>
                    <td className="p-2">{t.exitReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {rejected.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-medium text-zinc-400">
            Reddedilen / atlanan sinyaller ({rejected.length})
          </h2>
          <pre className="max-h-64 overflow-auto rounded border border-zinc-800 bg-zinc-900/50 p-3 text-xs">
            {JSON.stringify(rejected, null, 2)}
          </pre>
        </section>
      )}

      {row.error_message && (
        <p className="text-red-400">{row.error_message}</p>
      )}
    </div>
  );
}
