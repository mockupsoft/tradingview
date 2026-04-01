import { getLatestParityForRun } from "@/lib/db";
import { recordParityForRun } from "@/lib/parity-service";
import { touchDb } from "@/lib/run-service";
import { postRunParityBodySchema } from "@/lib/validation";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  touchDb();
  const { id } = await ctx.params;
  const row = getLatestParityForRun(id);
  if (!row) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({
    runId: id,
    parityId: row.id,
    createdAt: row.created_at,
    portalMetrics: JSON.parse(row.portal_metrics_json),
    tvMetrics: JSON.parse(row.tv_metrics_json),
    result: JSON.parse(row.result_json),
  });
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  touchDb();
  const { id } = await ctx.params;
  const body = await req.json();
  const parsed = postRunParityBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const out = recordParityForRun(id, parsed.data.tvMetrics);
  if (!out.ok) {
    return NextResponse.json(
      { error: out.error },
      { status: out.error === "not_found" ? 404 : 422 },
    );
  }
  return NextResponse.json({
    runId: id,
    parityId: out.parityId,
    ...out.result,
  });
}
