import type { NextRequest } from "next/server";
import { PlotlineApiError, getChart, getChartData } from "@/lib/api";
import { isStyle } from "@/lib/charts/styles";
import { SIZES, renderPng, renderSvg } from "@/lib/render";

const CACHE = "public, s-maxage=3600, stale-while-revalidate=86400";

const fail = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });

/** `?size=card|icon|embed&format=png|svg&style=<variant>&t=<hour bucket>&s=<share id>`; `style` draws with that variant instead of the chart's own, `t` and `s` only vary the CDN cache key. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/render/[id]">) {
  const { id } = await ctx.params;
  const q = req.nextUrl.searchParams;
  const sizeKey = q.get("size") ?? "card";
  const format = q.get("format") ?? "png";
  if (!Object.hasOwn(SIZES, sizeKey)) return fail(400, "invalid_request", "size must be card, icon or embed");
  if (format !== "png" && format !== "svg") return fail(400, "invalid_request", "format must be png or svg");

  const style = q.get("style");
  if (style !== null && !isStyle(style)) return fail(400, "invalid_request", "style must be a chart variant");

  try {
    const reqId = req.headers.get("x-request-id") ?? undefined;
    const [chart, data] = await Promise.all([getChart(id, reqId), getChartData(id, reqId)]);
    const svg = renderSvg(chart.spec, data, { ...SIZES[sizeKey], wordmark: chart.owner_plan === "free" }, style ?? undefined);
    const body = format === "svg" ? svg : (renderPng(svg) as BodyInit);
    return new Response(body, {
      headers: { "Content-Type": format === "svg" ? "image/svg+xml; charset=utf-8" : "image/png", "Cache-Control": CACHE },
    });
  } catch (err) {
    if (err instanceof PlotlineApiError) return fail(err.status >= 500 ? 502 : err.status, err.code, err.message);
    throw err;
  }
}
