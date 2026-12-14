import type { Metadata } from "next";
import SharePageView from "@/components/share/SharePageView";
import { getChartDataOnce, getChartOnce } from "@/lib/api";
import { heightFor } from "@/lib/charts/layout";
import { fmtPct, fmtPrice } from "@/lib/charts/model";

// Blocks on params and the Rust API; the route can't be prerendered per id anyway.
// ponytail: a missing id shows the 404 UI (+noindex) but the HTTP status is 200 once the PPR shell has flushed; real 404s need generateStaticParams.
export const instant = false;

const HOUR_MS = 3_600_000;
const WORD = { called: "shared", published: "published" } as const;

export async function generateMetadata({ params, searchParams }: PageProps<"/c/[id]">): Promise<Metadata> {
  const { id } = await params;
  const { s } = await searchParams;
  const [{ spec }, data] = await Promise.all([getChartOnce(id), getChartDataOnce(id)]);
  const a = data.anchor, since = a && data.stats.since_anchor_pct != null ? data.stats.since_anchor_pct : null;
  const title = since == null || !a ? `${spec.title} | plotline` : `${fmtPct(since)} since ${WORD[a.kind]} | ${spec.title}`;
  const description = since == null || !a ? (spec.prompt ?? spec.title) : `${spec.title}. ${a.kind === "called" ? "Shared" : "Published"} at ${fmtPrice(a.price)}, ${fmtPct(since)} since.`;
  // `t` rolls hourly so re-crawls get a fresh card. `s` only makes the URL unique (it busts X's per-URL card cache); the card image ignores it.
  const share = typeof s === "string" && /^\d{1,12}$/.test(s) ? `&s=${s}` : "";
  const image = { url: `/api/render/${encodeURIComponent(id)}?size=card&t=${Math.floor(Date.now() / HOUR_MS)}${share}`, width: 1200, height: heightFor(1200, spec.aspect), alt: description };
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
  const verified = chart.owner_wallet !== null && chart.owner_wallet === chart.spec.wallet?.address;
  return <SharePageView id={id} spec={chart.spec} data={data} wordmark={chart.owner_plan === "free"} verified={verified} />;
}
