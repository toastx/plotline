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
    <div className="fixed inset-0" style={{ background: chart.spec.theme.mode === "dark" ? "#0B0B0C" : "#FFFFFF" }}>
      <MultiLayerCanvas embed spec={chart.spec} data={data} wordmark={chart.owner_plan === "free"} />
    </div>
  );
}
