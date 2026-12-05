"use client";

import React, { useEffect, useState } from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import { DIRECTIONS, type Size } from '@/lib/charts/directions';

// Renders the spec's variant as SVG and maps the pointer to a time for the hover state
export default function DirectionChart({ spec, data, size, interactive, defaultHover = null }: {
    spec: ChartSpec;
    data: ChartData;
    size: Size;
    interactive?: boolean;
    /** Hover time (unix seconds) shown before the pointer moves. */
    defaultHover?: number | null;
}) {
    const [hover, setHover] = useState<number | null>(defaultHover);
    // Client-only: Node and the browser can differ in the last float digit, which breaks hydration
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    if (!mounted) return <div style={{ aspectRatio: `${size.W} / ${size.H}` }} />;
    const { svg, geom } = DIRECTIONS[spec.variant](spec, data, size, hover);
    if (!interactive) return svg();

    const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        const vx = ((e.clientX - r.left) / r.width) * size.W;
        if (vx < geom.x0 || vx > geom.x1) return setHover(null);
        setHover(geom.t0 + ((vx - geom.x0) / (geom.x1 - geom.x0)) * (geom.t1 - geom.t0));
    };
    return svg({ onPointerMove: onMove, onPointerLeave: () => setHover(defaultHover), style: { cursor: 'crosshair' } });
}
