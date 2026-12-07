"use client";

import React, { useEffect, useState } from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import type { Size } from "@/lib/charts/directions";
import { STYLES } from "@/lib/charts/styles";

// Renders the spec's variant as SVG and maps the pointer to a time for the hover state
export default function DirectionChart({ spec, data, size, interactive, defaultHover = null, onPlotClick }: {
    spec: ChartSpec;
    data: ChartData;
    size: Size;
    interactive?: boolean;
    /** Hover time (unix seconds) shown before the pointer moves. */
    defaultHover?: number | null;
    /** Click on the plot reports the time under the pointer (e.g. to add an annotation there). */
    onPlotClick?: (t: number) => void;
}) {
    const [hover, setHover] = useState<number | null>(defaultHover);
    // Client-only: Node and the browser can differ in the last float digit, which breaks hydration
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    if (!mounted) return <div style={{ aspectRatio: `${size.W} / ${size.H}` }} />;
    const { svg, geom } = STYLES[spec.variant](spec, data, size, hover);
    if (!interactive) return svg();

    const timeAt = (e: React.MouseEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        const vx = ((e.clientX - r.left) / r.width) * size.W;
        if (geom.at) return geom.at(vx);
        return vx < geom.x0 || vx > geom.x1 ? null : geom.t0 + ((vx - geom.x0) / (geom.x1 - geom.x0)) * (geom.t1 - geom.t0);
    };
    return svg({
        onPointerMove: e => setHover(timeAt(e)),
        onPointerLeave: () => setHover(defaultHover),
        onClick: onPlotClick && (e => { const t = timeAt(e); if (t !== null) onPlotClick(t); }),
        style: { cursor: 'crosshair' },
    });
}
