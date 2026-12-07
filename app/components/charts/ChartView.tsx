'use client';

import { useId } from 'react';
import DirectionChart from '@/components/charts/DirectionChart';
import PlotlineChart, { type PlotlineChartProps } from '@/components/charts/PlotlineChart';
import { EMBED } from '@/lib/charts/directions';
import { PLOTLINE_VARIANTS } from '@/lib/charts/styles';

/**
 * The product chart for a spec: the interactive `PlotlineChart` for the original variants, the registry's
 * styles for the rest. Those draw their own title, footer and wordmark, so the props that only shape
 * `PlotlineChart`'s chrome (toolbar, readouts, plot height, tag) don't apply to them.
 */
export default function ChartView(props: PlotlineChartProps) {
    const id = useId().replace(/:/g, '');
    if (PLOTLINE_VARIANTS.has(props.spec.variant)) return <PlotlineChart {...props} />;
    return (
        <DirectionChart spec={props.spec} data={props.data} size={{ ...EMBED, wordmark: props.wordmark, id }} interactive
            defaultHover={props.hoverT ?? null} onPlotClick={props.onPlotClick} />
    );
}
