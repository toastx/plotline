'use client';

import { useId } from 'react';
import DirectionChart from '@/components/charts/DirectionChart';
import MultiLayerCanvas, { type PlotlineChartProps } from '@/components/dashboard/MultiLayerCanvas';
import StyleCanvas from '@/components/dashboard/StyleCanvas';
import { EMBED } from '@/lib/charts/directions';
import { PLOTLINE_VARIANTS } from '@/lib/charts/styles';

const CANVAS_STYLES: ReadonlySet<string> = new Set(['paper', 'candle', 'hatch', 'margin', 'lime', 'cobalt']);

/**
 * The product chart for a spec: the zoomable canvas charts for heat, hairline, report, paper, candle, hatch, margin, lime and cobalt,
 * the registry's SVG styles for the rest. Those draw their own title, footer and wordmark, so the props that only shape
 * the canvas chart's chrome (toolbar, readouts, plot height, tag) don't apply to them.
 */
export default function ChartView(props: PlotlineChartProps) {
    const id = useId().replace(/:/g, '');
    if (PLOTLINE_VARIANTS.has(props.spec.variant)) return <MultiLayerCanvas {...props} />;
    if (CANVAS_STYLES.has(props.spec.variant)) return <StyleCanvas spec={props.spec} data={props.data} wordmark={props.wordmark} hoverT={props.hoverT} onPlotClick={props.onPlotClick} fill={props.fill} />;
    return (
        <DirectionChart spec={props.spec} data={props.data} size={{ ...EMBED, wordmark: props.wordmark, id }} interactive
            defaultHover={props.hoverT ?? null} onPlotClick={props.onPlotClick} />
    );
}
