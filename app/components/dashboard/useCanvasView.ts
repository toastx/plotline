'use client';
// Zoom and pan for the canvas charts: a spring-driven view (wheel, drag, fling, rubber band) and the frame loop.
// The chart supplies `draw`, which paints one frame for the time window [a, b] and returns true while it is still settling.
import { useEffect, useRef, useState } from 'react';
import type { Model } from '@/lib/charts/model';

const MIN_POINTS = 12;
const STIFF = 240, DAMP = 23;      // damping ratio ≈ 0.74 → ~1% overshoot, a soft settle
const FLING = 0.18;
const MAX_WHEEL = 60;

type Spring = { x: number; v: number; to: number };
function stepSpring(s: Spring, dt: number) {
    s.v += (STIFF * (s.to - s.x) - DAMP * s.v) * dt;
    s.x += s.v * dt;
}
function bump(s: Spring, kick: number, span: number) {
    const cap = span * 0.5;
    s.v = Math.max(-cap, Math.min(cap, s.v + kick));
}
const rubber = (over: number, dim: number) => (1 - 1 / ((Math.abs(over) * 0.55) / dim + 1)) * dim * Math.sign(over);

export type Frame = {
    ctx: CanvasRenderingContext2D;
    W: number; H: number;
    /** Visible time window, unix seconds. */
    a: number; b: number;
    now: number;
    /** Seconds since the previous frame (0 on a resize redraw). */
    dt: number;
    /** Pointer x over the canvas, or null. */
    ptr: number | null;
    dragging: boolean;
    /** Time under canvas x, or null outside the plot. */
    at: (x: number) => number | null;
    /** Manual y adjustment: scale `s` of the auto range and shift `d` of it. Neutral is `{ s: 1, d: 0 }`; see `fitY`. */
    y: { s: number; d: number };
};

/** The auto y range [lo, hi] scaled and shifted by the manual adjustment. */
export const fitY = (lo: number, hi: number, y: { s: number; d: number }): [number, number] => {
    const span = hi - lo, c = (lo + hi) / 2 + y.d * span;
    return [c - (span * y.s) / 2, c + (span * y.s) / 2];
};

type Opts = {
    m: Model;
    /** Start of the data window in candles from `m.t0` (a range tab narrows it). */
    u0: number;
    /** The plot's x range in px for a canvas `W` wide. */
    plotX: (W: number) => [number, number];
    /**
     * The plot's top and bottom in px, and where the time-axis strip starts, for a canvas `W` wide and `H` tall.
     * The strip outside the plot's x range is the price axis (wheel or drag zooms y, Shift+drag scrolls it);
     * the strip below the plot is the time axis (drag zooms x).
     */
    plotY: (H: number, W: number) => [number, number, number];
    draw: (f: Frame) => boolean;
    /** A click on the plot (not a drag) reports the time under the pointer and where it landed. */
    onClick?: (t: number, x: number, y: number) => void;
    /** The window to start in (and return to when the data changes), as candle offsets from `m.t0`; the whole data window when absent. */
    start?: { from: number; to: number };
};

export function useCanvasView(o: Opts) {
    const { m, u0 } = o, n = (m.t1 - m.t0) / m.dt;
    const [zoomed, setZoomed] = useState(false);   // a manual zoom/pan un-highlights the range tab
    const plotRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const center = useRef<Spring>({ x: n / 2, v: 0, to: n / 2 });
    const span = useRef<Spring>({ x: n, v: 0, to: n });
    const size = useRef({ w: 0, h: 0 });
    const ptr = useRef<number | null>(null);
    const drag = useRef<{ x: number; x0: number; c: number; t: number; moved: boolean } | null>(null);
    const ym = useRef({ s: 1, d: 0, ts: 1, td: 0 });   // manual y: current and target
    // A drag on an axis strip: zoom y, scroll y (Shift), or zoom x
    const adrag = useRef<{ kind: 'zoomY' | 'scrollY' | 'zoomX'; p: number; f: number; ts: number; td: number; span: number; anchor: number } | null>(null);
    const kickRef = useRef(() => {});
    const latest = useRef(o);
    latest.current = o;

    const clampSpan = (s: number) => Math.min(n - u0, Math.max(MIN_POINTS, s));
    const clampCenter = (c: number, s: number) => Math.min(n - s / 2, Math.max(u0 + s / 2, c));
    const plotW = () => { const [x0, x1] = o.plotX(size.current.w); return x1 - x0; };
    const viewA = () => center.current.x - span.current.x / 2;
    const uOf = (x: number) => viewA() + ((x - o.plotX(size.current.w)[0]) / plotW()) * span.current.x;
    const timeOf = (x: number) => {
        const [x0, x1] = latest.current.plotX(size.current.w);
        return x < x0 || x > x1 ? null : latest.current.m.t0 + uOf(x) * latest.current.m.dt;
    };

    /** Which axis strip a point is on: 'y' beside the plot, 'x' under it, else null. */
    const zoneAt = (x: number, y: number) => {
        const [x0, x1] = latest.current.plotX(size.current.w);
        return x < x0 || x > x1 ? 'y' : y > latest.current.plotY(size.current.h, size.current.w)[2] ? 'x' : null;
    };
    useEffect(() => {
        const { from, to } = latest.current.start ?? { from: 0, to: n };
        const lo = Math.max(0, Math.min(from, n - MIN_POINTS)), hi = Math.min(n, Math.max(to, lo + MIN_POINTS));
        center.current = { x: (lo + hi) / 2, v: 0, to: (lo + hi) / 2 };
        span.current = { x: hi - lo, v: 0, to: hi - lo };
        ym.current = { s: 1, d: 0, ts: 1, td: 0 };
        setZoomed(false);
    }, [m, n]);
    useEffect(() => kickRef.current());   // every render may have changed what `draw` paints

    useEffect(() => {
        const plot = plotRef.current, cv = canvasRef.current, ctx = cv?.getContext('2d');
        if (!plot || !cv || !ctx) return;
        let raf = 0, last = 0;
        const paint = (now: number, dt: number) => {
            const { w: W, h: H } = size.current, L = latest.current;
            if (!W || !H) return false;
            const a = L.m.t0 + viewA() * L.m.dt;
            return L.draw({ ctx, W, H, a, b: a + span.current.x * L.m.dt, now, dt, ptr: ptr.current, dragging: !!drag.current, at: timeOf, y: ym.current });
        };
        const tick = (now: number) => {
            raf = 0;
            const dt = Math.min(1 / 30, (now - last) / 1000);
            last = now;
            let moving = false;
            for (const s of drag.current ? [span.current] : [center.current, span.current]) {
                if (Math.abs(s.to - s.x) > 1e-3 || Math.abs(s.v) > 1e-2) { stepSpring(s, dt); moving = true; }
                else { s.x = s.to; s.v = 0; }
            }
            const Y = ym.current, ey = 1 - Math.exp(-14 * dt);
            if (Math.abs(Y.ts - Y.s) > 1e-3 || Math.abs(Y.td - Y.d) > 1e-4) { Y.s += (Y.ts - Y.s) * ey; Y.d += (Y.td - Y.d) * ey; moving = true; }
            else { Y.s = Y.ts; Y.d = Y.td; }
            if (paint(now, dt) || moving) kickRef.current();
        };
        kickRef.current = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };

        const ro = new ResizeObserver(([entry]) => {
            const dpr = window.devicePixelRatio || 1, { width, height } = entry.contentRect;
            size.current = { w: width, h: height };
            cv.width = width * dpr; cv.height = height * dpr;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            paint(performance.now(), 0);
        });
        ro.observe(plot);
        void document.fonts.ready.then(() => kickRef.current());

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const rect = cv.getBoundingClientRect(), Y = ym.current;
            if (zoneAt(e.clientX - rect.left, e.clientY - rect.top) === 'y') {   // scale y about the pointer
                const [top, bottom] = latest.current.plotY(size.current.h, size.current.w), fy = Math.min(1, Math.max(0, (e.clientY - rect.top - top) / (bottom - top)));
                const ts = Math.min(20, Math.max(0.05, Y.ts * Math.exp(Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.003))));
                Y.td += (0.5 - fy) * (Y.ts - ts);
                Y.ts = ts;
                return kickRef.current();
            }
            setZoomed(true);
            const c = center.current, s = span.current;
            if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                const dx = Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, e.deltaX));
                const wanted = c.to + (dx / plotW()) * s.to;
                c.to = clampCenter(wanted, s.to);
                if (wanted !== c.to) bump(c, (wanted - c.to) * 5, s.to);
            } else {
                const dy = Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, e.deltaY));
                const k = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.003));
                const anchor = uOf(e.clientX - cv.getBoundingClientRect().left);
                const f = (anchor - viewA()) / s.x;
                const wanted = s.to * k;
                s.to = clampSpan(wanted);
                if (wanted !== s.to) bump(s, s.to * (k - 1) * 5, s.to);
                c.to = clampCenter(anchor - s.to * (f - 0.5), s.to);
            }
            kickRef.current();
        };
        cv.addEventListener('wheel', onWheel, { passive: false });
        kickRef.current();

        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            cv.removeEventListener('wheel', onWheel);
            kickRef.current = () => {};
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- clamps and `draw` are read through refs
    }, [m, u0]);

    const localX = (e: React.PointerEvent<HTMLCanvasElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
    const localY = (e: React.PointerEvent<HTMLCanvasElement>) => e.clientY - e.currentTarget.getBoundingClientRect().top;
    const bind = {
        onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const x = localX(e), y = localY(e), zone = zoneAt(x, y), [top, bottom] = o.plotY(size.current.h, size.current.w), [x0, x1] = o.plotX(size.current.w);
            if (zone) {   // zooming about the point that was pressed
                adrag.current = {
                    kind: zone === 'x' ? 'zoomX' : e.shiftKey ? 'scrollY' : 'zoomY', p: zone === 'x' ? x : y,
                    f: Math.min(1, Math.max(0, zone === 'x' ? (x - x0) / (x1 - x0) : (y - top) / (bottom - top))),
                    ts: ym.current.ts, td: ym.current.td, span: span.current.x, anchor: uOf(x),
                };
                return;
            }
            center.current.v = 0;
            drag.current = { x: localX(e), x0: localX(e), c: center.current.x, t: performance.now(), moved: false };
            kickRef.current();
        },
        onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => {
            const x = ptr.current = localX(e), d = drag.current, Y = ym.current;
            const zone = adrag.current ? { zoomX: 'x', zoomY: 'y', scrollY: 'y' }[adrag.current.kind] : zoneAt(x, localY(e));
            e.currentTarget.style.cursor = zone === 'x' ? 'ew-resize' : zone === 'y' ? 'ns-resize' : o.onClick ? 'pointer' : 'crosshair';
            const A = adrag.current;
            if (A) {
                const [top, bottom] = o.plotY(size.current.h, size.current.w);
                if (A.kind === 'zoomX') {   // drag right to zoom in
                    const sp = span.current, c = center.current;
                    sp.x = sp.to = clampSpan(A.span * Math.exp(-(x - A.p) * 0.006));
                    c.x = c.to = clampCenter(A.anchor - sp.x * (A.f - 0.5), sp.x);
                    setZoomed(true);
                } else if (A.kind === 'scrollY') Y.d = Y.td = A.td + ((localY(e) - A.p) / (bottom - top)) * Y.ts;
                else {   // drag up to zoom in
                    Y.s = Y.ts = Math.min(20, Math.max(0.05, A.ts * Math.exp((localY(e) - A.p) * 0.006)));
                    Y.d = Y.td = A.td + (0.5 - A.f) * (A.ts - Y.ts);
                }
                return kickRef.current();
            }
            if (!d) return kickRef.current();
            d.moved ||= Math.abs(x - d.x0) > 3;
            setZoomed(true);
            const s = span.current.x;
            const raw = d.c - ((x - d.x) / plotW()) * s;
            const bounded = clampCenter(raw, s);
            const next = bounded + rubber(raw - bounded, s);
            const now = performance.now();
            const inst = (next - center.current.x) / (Math.max(1, now - d.t) / 1000);
            center.current.v = 0.8 * inst + 0.2 * center.current.v;
            center.current.x = center.current.to = next;
            d.t = now;
            kickRef.current();
        },
        onPointerUp: (e: React.PointerEvent<HTMLCanvasElement>) => {
            const d = drag.current, c = center.current;
            adrag.current = null;
            if (!d) return;
            if (performance.now() - d.t > 80) c.v = 0;
            c.to = clampCenter(c.x + c.v * FLING, span.current.to);
            drag.current = null;
            const t = d.moved ? null : timeOf(localX(e));
            if (t !== null) o.onClick?.(t, localX(e), localY(e));
            kickRef.current();
        },
        onPointerCancel: () => { drag.current = null; adrag.current = null; },
        /** Double-click on an axis strip puts that axis back: y to auto, x to the whole data window. */
        onDoubleClick: (e: React.MouseEvent<HTMLCanvasElement>) => {
            const r = e.currentTarget.getBoundingClientRect(), zone = zoneAt(e.clientX - r.left, e.clientY - r.top);
            if (zone === 'y') { ym.current.ts = 1; ym.current.td = 0; }
            else if (zone === 'x') { span.current.to = n - u0; center.current.to = (u0 + n) / 2; setZoomed(false); }
            kickRef.current();
        },
        onPointerLeave: () => { ptr.current = null; kickRef.current(); },
    };

    return {
        plotRef, canvasRef, bind, zoomed,
        kick: () => kickRef.current(),
        /** The window the view is settling on, unix seconds. */
        window: () => {
            const { m: M } = latest.current, a = M.t0 + (center.current.to - span.current.to / 2) * M.dt;
            return { a, b: a + span.current.to * M.dt };
        },
        /** Ease the view to fill the data window that starts `u` candles after `m.t0`. */
        fit: (u: number) => {
            setZoomed(false);
            span.current.to = n - u;
            center.current.to = (u + n) / 2;
            kickRef.current();
        },
    };
}
