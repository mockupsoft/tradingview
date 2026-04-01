/**
 * executeRun() ile POST /api/runs ile aynı yolu kullanır; runs tablosunu büyütür.
 * Kullanım: npx tsx scripts/run-bulk-backtests.ts [count]
 */
import { getDb } from "../lib/db";
import { executeRun } from "../lib/run-service";

const SYMBOLS = [
  "BTCUSDT",
  "ETHUSDT",
  "BNBUSDT",
  "SOLUSDT",
  "XRPUSDT",
  "ADAUSDT",
  "DOGEUSDT",
  "AVAXUSDT",
  "DOTUSDT",
  "LINKUSDT",
];

async function main() {
  const want = Math.min(220, Math.max(1, parseInt(process.argv[2] ?? "55", 10) || 55));
  let ok = 0;
  let fail = 0;
  let lastErr = "";

  for (let i = 0; i < want; i++) {
    const symbol = SYMBOLS[i % SYMBOLS.length]!;
    const r = await executeRun({
      symbol,
      engine: "apex_v16",
      strictDataQuality: true,
    });
    if (r.ok) {
      ok++;
    } else {
      fail++;
      if (r.error === "data_quality") lastErr = "data_quality";
      else if (r.error === "engine") lastErr = `engine:${r.message}`;
      else lastErr = String(r);
    }
    if ((i + 1) % 10 === 0) {
      const c = (
        getDb()
          .prepare(
            `SELECT COUNT(*) as c FROM runs WHERE status = 'ok' AND metrics_json IS NOT NULL`,
          )
          .get() as { c: number }
      ).c;
      console.log(JSON.stringify({ iteration: i + 1, okSoFar: ok, failSoFar: fail, validRunsInDb: c }));
    }
  }

  const valid = (
    getDb()
      .prepare(
        `SELECT COUNT(*) as c FROM runs WHERE status = 'ok' AND metrics_json IS NOT NULL`,
      )
      .get() as { c: number }
  ).c;

  console.log(
    JSON.stringify(
      {
        requested: want,
        executeOk: ok,
        executeFail: fail,
        lastError: lastErr || null,
        validRunsTotal: valid,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
