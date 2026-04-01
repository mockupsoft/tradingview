import { getRejectionAnalysisByRunId } from "@/lib/db";
import { computeAndPersistRunIntelligence } from "@/lib/run-intelligence";
import { touchDb } from "@/lib/run-service";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  touchDb();
  const { id } = await ctx.params;
  let row = getRejectionAnalysisByRunId(id);
  if (!row) {
    computeAndPersistRunIntelligence(id);
    row = getRejectionAnalysisByRunId(id);
  }
  if (!row) {
    return NextResponse.json(
      { error: "rejection_analysis_unavailable", runId: id },
      { status: 404 },
    );
  }
  return NextResponse.json({
    runId: id,
    createdAt: row.created_at,
    rejectionAnalysis: JSON.parse(row.analysis_json),
  });
}
