import type { Metadata } from "next";
import MultiLayerCanvas from "@/components/dashboard/MultiLayerCanvas";
import { getChartDataOnce, getChartOnce } from "@/lib/api";

// Blocks on params and the Rust API. frame-ancestors is set in next.config.ts; see the 404-status note in /c/[id].
export const instant = false;

export const metadata: Metadata = { robots: { index: false } };

export default async function EmbedPage({ params }: PageProps<"/e/[id]">) {
  const { id } = await params;
  const [chart, data] = await Promise.all([getChartOnce(id), getChartDataOnce(id)]);
  return (
    <>
      {/* The page is transparent, so the card sits on whatever background the host has; the card itself is the one the builder shows */}
      <style>{"html,body{background:transparent!important}"}</style>
      <MultiLayerCanvas creditTarget="_top" spec={chart.spec} data={data} wordmark={chart.owner_plan === "free"} />
    </>
  );
}
