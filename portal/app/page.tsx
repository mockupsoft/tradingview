import Link from "next/link";
import { listRuns } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const runs = listRuns(50);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Son koşular</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Her satır bir retest kaydıdır. Manifest: motor sürümü, veri hash,
          strateji parametre hash — tekrarlanabilirlik için.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-zinc-800">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900/50">
              <th className="p-3 font-medium">Zaman</th>
              <th className="p-3 font-medium">Sembol</th>
              <th className="p-3 font-medium">Strateji</th>
              <th className="p-3 font-medium">Durum</th>
              <th className="p-3 font-medium">Net %</th>
              <th className="p-3 font-medium">İşlem</th>
              <th className="p-3 font-medium" />
            </tr>
          </thead>
          <tbody>
            {runs.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-zinc-500">
                  Henüz koşu yok.{" "}
                  <Link href="/runs/new" className="text-sky-400 underline">
                    Yeni retest
                  </Link>
                </td>
              </tr>
            ) : (
              runs.map((r) => {
                const m = r.metrics_json
                  ? (JSON.parse(r.metrics_json) as { netReturnPct: number;
                      totalTrades: number })
                  : null;
                return (
                  <tr
                    key={r.id}
                    className="border-b border-zinc-800/80 hover:bg-zinc-900/40"
                  >
                    <td className="p-3 font-mono text-xs text-zinc-500">
                      {new Date(r.created_at).toISOString()}
                    </td>
                    <td className="p-3">{r.symbol}</td>
                    <td className="p-3">{r.strategy_name}</td>
                    <td className="p-3">
                      <span
                        className={
                          r.status === "ok"
                            ? "text-emerald-400"
                            : "text-red-400"
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="p-3 font-mono">
                      {m ? `${m.netReturnPct.toFixed(2)}%` : "—"}
                    </td>
                    <td className="p-3 font-mono">
                      {m ? m.totalTrades : "—"}
                    </td>
                    <td className="p-3">
                      <Link
                        href={`/runs/${r.id}`}
                        className="text-sky-400 hover:underline"
                      >
                        Detay
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
