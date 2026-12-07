import type { NextRequest } from "next/server";
import { PlotlineApiError, getChart } from "@/lib/api";

/** Metadata for a saved chart (original title, locked anchor_price and timestamp) for re-sharing without mutating it. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const reqId = req.headers.get("x-request-id") ?? undefined;
    const chart = await getChart(id, reqId);
    return Response.json({
      id: chart.id,
      title: chart.spec.title,
      anchor_price: chart.anchor_price,
      anchor_at: chart.spec.anchor?.at ?? chart.created_at,
      created_at: chart.created_at,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof PlotlineApiError) {
      return Response.json({ error: { code: err.code, message: err.message } }, { status: err.status >= 500 ? 502 : err.status });
    }
    throw err;
  }
}
