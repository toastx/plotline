import type { Metadata } from "next";
import Link from "next/link";
import MultiLayerCanvas from "@/components/dashboard/MultiLayerCanvas";
import { getChartDataOnce, getChartOnce } from "@/lib/api";
import { fmtPct, fmtPrice } from "@/lib/charts/model";

// Blocks on params and the Rust API; the route can't be prerendered per id anyway.
// ponytail: a missing id shows the 404 UI (+noindex) but the HTTP status is 200 once the PPR shell has flushed; real 404s need generateStaticParams.
export const instant = false;

const HOUR_MS = 3_600_000;

export async function generateMetadata({ params, searchParams }: PageProps<"/c/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { s } = await searchParams;
  const [{ spec }, data] = await Promise.all([getChartOnce(id), getChartDataOnce(id)]);
  const since = data.anchor && data.stats.since_anchor_pct != null ? data.stats.since_anchor_pct : null;
  const title = since == null || !data.anchor ? `${spec.title} | plotline` : `${fmtPct(since)} since ${data.anchor.kind} | ${spec.title}`;
  const description = since == null || !data.anchor ? (spec.prompt ?? spec.title) : `${spec.title}. ${data.anchor.kind === "called" ? "Called" : "Published"} at ${fmtPrice(data.anchor.price)}, ${fmtPct(since)} since.`;
  // `t` rolls hourly so re-crawls get a fresh card. `s` (Receipts) only makes the URL unique: the card image ignores it.
  const share = typeof s === "string" && /^\d{1,12}$/.test(s) ? `&s=${s}` : "";
  const image = { url: `/api/render/${encodeURIComponent(id)}?size=card&t=${Math.floor(Date.now() / HOUR_MS)}${share}`, width: 1200, height: 630, alt: description };
  return {
    title,
    description,
    openGraph: { title, description, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image.url, alt: description }] },
  };
}

export default async function SharePage({ params }: PageProps<"/c/[id]">) {
  const { id } = await params;
  const [chart, data] = await Promise.all([getChartOnce(id), getChartDataOnce(id)]);
  const dark = chart.spec.theme.mode === "dark";

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center gap-8 p-6"
      style={{ background: dark ? "#070708" : "#E9E7E2" }}
    >
      <MultiLayerCanvas spec={chart.spec} data={data} wordmark={chart.owner_plan === "free"} />
      <Link
        href="/"
        className="rounded-full px-6 py-3 text-sm font-medium transition-opacity hover:opacity-80"
        style={{ background: dark ? "#F4F4F5" : "#0B0B0C", color: dark ? "#0B0B0C" : "#F4F4F5" }}
      >
        Make your own chart
      </Link>
    </main>
  );
}
