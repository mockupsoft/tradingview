import { executeSweep } from "@/lib/sweep-service";
import { touchDb } from "@/lib/run-service";
import { postSweepBodySchema } from "@/lib/validation";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(req: Request) {
  touchDb();
  const body = await req.json();
  const parsed = postSweepBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    const result = await executeSweep(parsed.data);
    if (!result.ok) {
      return NextResponse.json(
        { error: "data_quality", quality: result.quality },
        { status: 422 },
      );
    }
    return NextResponse.json({
      sweepId: result.sweepId,
      dataSnapshotId: result.dataSnapshotId,
      overfittingScore: result.summary.overfittingScore,
      bestMetric: result.summary.bestMetric,
      worstMetric: result.summary.worstMetric,
      combinations: result.summary.combinations,
      bestConfig: result.summary.bestConfig,
      worstConfig: result.summary.worstConfig,
      results: result.summary.results,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "sweep_failed", message: msg }, { status: 400 });
  }
}
