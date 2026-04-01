import { getRunById } from "@/lib/db";
import { compareMetrics } from "@/lib/compare";
import { touchDb } from "@/lib/run-service";
import type { Metrics } from "@/lib/types";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  touchDb();
  const { searchParams } = new URL(req.url);
  const a = searchParams.get("a");
  const b = searchParams.get("b");
  if (!a || !b) {
    return NextResponse.json(
      { error: "query_a_and_b_required" },
      { status: 400 },
    );
  }
  const ra = getRunById(a);
  const rb = getRunById(b);
  if (!ra || !rb) {
    return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  }
  if (ra.data_snapshot_id !== rb.data_snapshot_id) {
    return NextResponse.json(
      {
        error: "different_data_snapshot",
        message:
          "Karşılaştırma yalnızca aynı OHLCV snapshot (data_snapshot_id) için anlamlıdır.",
        dataSnapshotA: ra.data_snapshot_id,
        dataSnapshotB: rb.data_snapshot_id,
      },
      { status: 400 },
    );
  }
  if (!ra.metrics_json || !rb.metrics_json) {
    return NextResponse.json(
      { error: "incomplete_metrics" },
      { status: 400 },
    );
  }
  const ma = JSON.parse(ra.metrics_json) as Metrics;
  const mb = JSON.parse(rb.metrics_json) as Metrics;
  const rows = compareMetrics(ma, mb);
  return NextResponse.json({
    ok: true,
    sameDataSnapshot: true,
    dataSnapshotId: ra.data_snapshot_id,
    runA: {
      id: ra.id,
      strategyName: ra.strategy_name,
      engineVersion: ra.engine_version,
      manifest: JSON.parse(ra.manifest_json),
    },
    runB: {
      id: rb.id,
      strategyName: rb.strategy_name,
      engineVersion: rb.engine_version,
      manifest: JSON.parse(rb.manifest_json),
    },
    rows,
  });
}
