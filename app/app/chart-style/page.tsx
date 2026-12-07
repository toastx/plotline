import type { Metadata } from "next";
import type { ChartData, ChartSpec } from "@plotline/types";
import MultiLayerCanvas from "@/components/dashboard/MultiLayerCanvas";
import { getChartDataOnce, getChartOnce } from "@/lib/api";

// The Claude Design "Plotline Chart Style" board, rendered from the built-in demo charts.
export const instant = false;
export const metadata: Metadata = { title: "Chart style | plotline", robots: { index: false } };

const themed = (spec: ChartSpec, mode: "light" | "dark"): ChartSpec => ({ ...spec, theme: { ...spec.theme, mode } });

export default async function ChartStylePage() {
  const [demo, demoData, wallet, walletData] = await Promise.all([
    getChartOnce("demo"), getChartDataOnce("demo"), getChartOnce("demo-wallet"), getChartDataOnce("demo-wallet"),
  ]);
  const twoThirds = (d: ChartData) => { const c = d.series[0].candles; return c[0][0] + ((c[c.length - 1][0] - c[0][0]) * 2) / 3; };
  const frames = [
    { label: "Light · hover", spec: themed(demo.spec, "light"), data: demoData, id: "demo", hoverT: twoThirds(demoData), hoverHint: "Hover to inspect" },
    { label: "Dark · hover", spec: themed(demo.spec, "dark"), data: demoData, id: "demo", hoverT: twoThirds(demoData), hoverHint: "Hover to inspect" },
    { label: "Light · called", spec: themed(demo.spec, "light"), data: demoData, id: "demo" },
    { label: "Dark · wallet trades", spec: themed(wallet.spec, "dark"), data: walletData, id: "demo-wallet" },
  ];
  return (
    <main style={{ background: "#E9E9EF", color: "#27187E", padding: 48, minHeight: "100vh", fontFamily: "var(--font-jakarta)" }}>
      <span style={{ font: "400 12px/16px var(--font-geist-mono)", color: "#5B5294" }}>Chart component</span>
      <h1 style={{ margin: "8px 0 32px", font: "400 48px/56px var(--font-jakarta)", letterSpacing: -1 }}>Chart style</h1>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(560px, 1fr))", gap: 48 }}>
        {frames.map(f => (
          <div key={f.label} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <span style={{ font: "400 12px/16px var(--font-geist-mono)", color: "#5B5294" }}>{f.label}</span>
            <MultiLayerCanvas spec={f.spec} data={f.data} wordmark chartId={f.id} hoverT={f.hoverT} hoverHint={f.hoverHint} />
          </div>
        ))}
      </div>
    </main>
  );
}
