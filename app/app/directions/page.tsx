import DirectionsGallery from "@/components/charts/DirectionsGallery";
import { getChartData, getChart } from "@/lib/api";

export const instant = false;

const DEMOS = ["demo", "demo-wallet"];

export default async function Directions() {
  const demos = await Promise.all(DEMOS.map(async id => {
    const [{ spec }, data] = await Promise.all([getChart(id), getChartData(id)]);
    return { id, spec, data };
  }));
  return <DirectionsGallery demos={demos} />;
}
