import { listRuns } from "@/lib/db";
import { executeRun, touchDb } from "@/lib/run-service";
import { postRunBodySchema } from "@/lib/validation";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  touchDb();
  const rows = listRuns(100);
  return NextResponse.json({
    runs: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      status: r.status,
      engineVersion: r.engine_version,
      symbol: r.symbol,
      strategyName: r.strategy_name,
      metrics: r.metrics_json ? JSON.parse(r.metrics_json) : null,
      manifest: JSON.parse(r.manifest_json),
    })),
  });
}

export async function POST(req: Request) {
  touchDb();
  const body = await req.json();
  const parsed = postRunBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const result = await executeRun(parsed.data);
  if (!result.ok && result.error === "data_quality") {
    return NextResponse.json(
      { error: "data_quality", quality: result.quality },
      { status: 422 },
    );
  }
  if (!result.ok && result.error === "engine") {
    return NextResponse.json(
      { error: "engine", message: result.message, runId: result.runId },
      { status: 500 },
    );
  }
  if (!result.ok) {
    return NextResponse.json({ error: "unknown" }, { status: 500 });
  }
  return NextResponse.json({
    runId: result.runId,
    manifest: result.manifest,
    quality: result.quality,
    degraded: result.degraded,
    metrics: result.metrics,
    tradeCount: result.tradeCount,
  });
}
