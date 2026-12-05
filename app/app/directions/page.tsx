import DirectionsGallery from "@/components/charts/DirectionsGallery";
import { getChartData, getChart } from "@/lib/api";

export const instant = false;

export default async function Directions() {
  const [{ spec }, data] = await Promise.all([getChart("demo"), getChartData("demo")]);
  return <DirectionsGallery spec={spec} data={data} />;
}
