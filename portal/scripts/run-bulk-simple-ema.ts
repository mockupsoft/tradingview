import { getDb } from "../lib/db";
import { executeRun } from "../lib/run-service";
import { defaultSimpleEmaConfig } from "../lib/strategy-defaults";

const SYMBOLS = [
  "BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT",
  "ADAUSDT", "DOGEUSDT", "AVAXUSDT", "DOTUSDT", "LINKUSDT",
];

async function main() {
  const want = parseInt(process.argv[2] ?? "40", 10) || 40;
  let ok = 0;
  for (let i = 0; i < want; i++) {
    const cfg = defaultSimpleEmaConfig();
    cfg.fast = 8 + (i % 5);
    cfg.slow = 20 + (i % 8);
    const r = await executeRun({
      symbol: SYMBOLS[i % SYMBOLS.length]!,
      engine: "simple_ema_v1",
      config: cfg,
      strictDataQuality: true,
    });
    if (r.ok) ok++;
  }
  const valid = (
    getDb()
      .prepare(
        `SELECT COUNT(*) as c FROM runs WHERE status = 'ok' AND metrics_json IS NOT NULL`,
      )
      .get() as { c: number }
  ).c;
  console.log(JSON.stringify({ requested: want, ok, validRunsTotal: valid }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
