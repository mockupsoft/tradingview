#!/usr/bin/env node
/**
 * Kullanım: node scripts/parity-diff.mjs portal-metrics.json tv-metrics.json
 * TV tarafında metrikleri JSON olarak kaydettiğinizi varsayar (manuel export).
 * Şema örneği: { netReturnPct, totalTrades, profitFactor, maxDrawdownPct }
 * Toleranslar sunucudaki `lib/services/validation/parityChecker.ts` ile aynı olmalı.
 */
import fs from "fs";

const [aPath, bPath] = process.argv.slice(2);
if (!aPath || !bPath) {
  console.error(
    "Kullanım: node parity-diff.mjs <portal.json> <tradingview.json>",
  );
  process.exit(1);
}

const A = JSON.parse(fs.readFileSync(aPath, "utf8"));
const B = JSON.parse(fs.readFileSync(bPath, "utf8"));

const keys = [
  "netReturnPct",
  "totalTrades",
  "profitFactor",
  "maxDrawdownPct",
];

const tol = {
  netReturnPct: 1.5,
  totalTrades: 1,
  profitFactor: 0.15,
  maxDrawdownPct: 2,
};

let ok = true;
for (const k of keys) {
  const va = A[k];
  const vb = B[k];
  if (va === undefined || vb === undefined) {
    console.warn(`Eksik alan: ${k}`);
    ok = false;
    continue;
  }
  let pass = false;
  if (k === "totalTrades") {
    pass = Math.abs(va - vb) <= tol.totalTrades;
  } else {
    pass = Math.abs(va - vb) <= tol[k];
  }
  console.log(
    `${k}: portal=${va} tv=${vb} delta=${(vb - va).toFixed(4)} ${pass ? "OK" : "FAIL"}`,
  );
  if (!pass) ok = false;
}

console.log(ok ? "\nSONUÇ: tolerans içinde (öneri — kendi eşiğinizi kullanın)." : "\nSONUÇ: tolerans dışı — veri/motor incelemesi gerekir.");
process.exit(ok ? 0 : 1);
