import { getDataSnapshotById, getRunById } from "@/lib/db";
import { buildInsights } from "@/lib/insights";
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
  if (!row || row.status !== "ok" || !row.metrics_json || !row.trades_json) {
    return NextResponse.json(
      { error: "not_found_or_incomplete" },
      { status: 404 },
    );
  }
  const snap = getDataSnapshotById(row.data_snapshot_id);
  const barCount = snap?.candles1h.length ?? 0;
  const metrics = JSON.parse(row.metrics_json);
  const trades = JSON.parse(row.trades_json);
  const insights = buildInsights({
    metrics,
    trades,
    barCount,
    symbol: row.symbol,
  });
  return NextResponse.json({
    runId: id,
    engineVersion: row.engine_version,
    insights,
  });
}
