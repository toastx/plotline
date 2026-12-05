import type { Metadata } from "next";
import PlotlineChart from "@/components/charts/PlotlineChart";
import { getChartDataOnce, getChartOnce } from "@/lib/api";

// Blocks on params and the Rust API. frame-ancestors is set in next.config.ts; see the 404-status note in /c/[id].
export const instant = false;

export const metadata: Metadata = { robots: { index: false } };

export default async function EmbedPage({ params }: PageProps<"/e/[id]">) {
  const { id } = await params;
  const [chart, data] = await Promise.all([getChartOnce(id), getChartDataOnce(id)]);
  return (
    <>
      {/* The chart is transparent and the page too, so it sits on whatever background the host has */}
      <style>{"html,body{background:transparent!important}"}</style>
      <div className="fixed inset-0 overflow-hidden">
        <PlotlineChart fill transparent showToolbar={false} showReadouts={false} spec={chart.spec} data={data} wordmark={chart.owner_plan === "free"} />
      </div>
    </>
  );
}
