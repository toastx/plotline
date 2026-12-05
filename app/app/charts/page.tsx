import type { Metadata } from "next";
import MyChartsView from "@/components/mycharts/MyChartsView";

export const metadata: Metadata = { title: "My charts | plotline", robots: { index: false } };

export default function MyCharts() {
  return <MyChartsView />;
}
