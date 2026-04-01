import { getRunById } from "@/lib/db";
import { touchDb } from "@/lib/run-service";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  touchDb();
  const { id } = await ctx.params;
  const row = getRunById(id);
  if (!row) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({
    id: row.id,
    createdAt: row.created_at,
    status: row.status,
    engineVersion: row.engine_version,
    symbol: row.symbol,
    strategyName: row.strategy_name,
    config: JSON.parse(row.config_json),
    metrics: row.metrics_json ? JSON.parse(row.metrics_json) : null,
    trades: row.trades_json ? JSON.parse(row.trades_json) : [],
    rejectedSignals: row.rejected_signals_json
      ? JSON.parse(row.rejected_signals_json)
      : [],
    manifest: JSON.parse(row.manifest_json),
    errorMessage: row.error_message,
  });
}
