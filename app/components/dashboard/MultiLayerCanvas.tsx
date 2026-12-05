// components/dashboard/MultiLayerCanvas.tsx
// The interactive chart (embed + share page), driven by (spec, data), placed by time, in the spec's variant:
//   DOM:        header, stat row, range tabs, footer (crisp, clickable)
//   Canvas 1:   grid, lines (heat / hairline / report styling), anchor, trades, event pills. Redrawn only when the view moves.
//   Canvas 2:   crosshair, dots and tooltip. Redrawn every frame the pointer moves.
"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import {
    ANCHOR_LABEL, accOf, buildModel, domainOf, fmtAxis, fmtVolume, volumeLabel, fmtDay, fmtPct, fmtPctTick, fmtSignedUsd, fmtStamp, lowerBound, mix, nearest, nice,
    onColor, paletteOf, partsText, priceParts, probe, seriesColors, splitPrice, timeTicks, clusterTrades, type Part,
} from '@/lib/charts/model';

// ---------- layout + motion ----------
const PAD = { top: 34, right: 64, bottom: 26, left: 0 };   // top leaves room for event pills
const MIN_POINTS = 12;
const STIFF = 240, DAMP = 23;      // damping ratio ≈ 0.74 → ~1% overshoot, a soft settle
const Y_EASE = 14;
const FLING = 0.18;
const MAX_WHEEL = 60;
const DAY = 86400;
const RANGES: [string, number][] = [['1D', DAY], ['7D', 7 * DAY], ['1M', 30 * DAY], ['3M', 90 * DAY]];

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

type Run = { p: Part[] | string; fill: string; w?: number; mono?: boolean };
const tri = (ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, up: boolean) => {
    const t = s * 0.87, d = up ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(cx, cy - d * t * 0.6); ctx.lineTo(cx + s / 2, cy + d * t * 0.4); ctx.lineTo(cx - s / 2, cy + d * t * 0.4);
    ctx.closePath();
};

const Parts = ({ p }: { p: Part[] }) => <>{p.map((x, i) => typeof x === 'string' ? x : <sub key={i} className="text-[0.72em] leading-none">{x.sub}</sub>)}</>;

export default function MultiLayerCanvas({ spec, data, wordmark = false, embed = false }: {
    spec: ChartSpec; data: ChartData;
    /** Show the plotline wordmark (free plan). */
    wordmark?: boolean;
    /** Fill the parent (iframe) instead of rendering as a rounded card. */
    embed?: boolean;
}) {
    const m = useMemo(() => buildModel(spec, data), [spec, data]);
    const dark = spec.theme.mode === 'dark', variant = spec.variant;
    const th = paletteOf(dark), A = accOf(spec.theme.accent, th.bg, dark), cols = seriesColors(th, A.line);
    const dt = m.dt, n = (m.t1 - m.t0) / dt;     // the view is measured in primary-candle units from t0
    const { stats } = data;
    const since = stats.since_anchor_pct ?? stats.change_pct;
    const sinceLabel = m.anchor ? `Since ${ANCHOR_LABEL[m.anchor.kind].toLowerCase()}` : 'Change';
    const tabs = useMemo(() => [...RANGES.filter(([, s]) => s / dt >= MIN_POINTS && s < m.t1 - m.t0), ['All', Infinity] as [string, number]], [dt, m]);
    const [activeRange, setActiveRange] = useState<string | null>('All');

    const wrapRef = useRef<HTMLDivElement | null>(null);
    const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const dynamicCanvasRef = useRef<HTMLCanvasElement | null>(null);

    const center = useRef<Spring>({ x: n / 2, v: 0, to: n / 2 });
    const span = useRef<Spring>({ x: n, v: 0, to: n });
    const yRange = useRef({ min: 0, max: 1, ready: false });
    const fonts = useRef({ sans: 'sans-serif', mono: 'monospace' });
    const size = useRef({ w: 0, h: 0 });
    const mouse = useRef<{ x: number; y: number } | null>(null);
    const drag = useRef<{ x: number; c: number; t: number } | null>(null);
    const frame = useRef(0);
    const lastTime = useRef(0);
    const bgDirty = useRef(true);
    const rangeRef = useRef(activeRange);

    const clampSpan = (s: number) => Math.min(n, Math.max(MIN_POINTS, s));
    const clampCenter = (c: number, s: number) => Math.min(n - s / 2, Math.max(s / 2, c));

    const x1 = () => size.current.w - PAD.right;
    const plotW = () => x1() - PAD.left;
    const viewA = () => center.current.x - span.current.x / 2;
    const xOf = (u: number) => PAD.left + ((u - viewA()) / span.current.x) * plotW();
    const uOf = (x: number) => viewA() + ((x - PAD.left) / plotW()) * span.current.x;
    const xOfT = (t: number) => xOf((t - m.t0) / dt);
    const tOfX = (x: number) => m.t0 + uOf(x) * dt;
    const yTop = PAD.top + 8;
    const yBot = () => size.current.h - PAD.bottom;
    const yOf = (v: number) => {
        const { min, max } = yRange.current;
        return yBot() - ((v - min) / (max - min || 1)) * (yBot() - yTop);
    };
    const font = (sz: number, weight = 400, mono = false) => `${weight} ${sz}px ${mono ? fonts.current.mono : fonts.current.sans}`;

    const fit = (c: HTMLCanvasElement) => {
        const dpr = window.devicePixelRatio || 1;
        c.width = size.current.w * dpr;
        c.height = size.current.h * dpr;
        c.getContext('2d')!.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    // Index range of line `i` that is on screen (plus one point each side so the line reaches the edge)
    const visibleRange = (i: number): [number, number] => {
        const ts = m.lines[i].t, a = m.t0 + viewA() * dt, b = a + span.current.x * dt;
        return [Math.max(0, lowerBound(ts, a) - 1), Math.min(ts.length - 1, lowerBound(ts, b))];
    };
    // Visible indices thinned to roughly two per pixel
    const strideIdx = (i: number, perPx = 2) => {
        const [lo, hi] = visibleRange(i), s = Math.max(1, Math.floor((hi - lo) / (plotW() * perPx))), out: number[] = [];
        for (let j = lo; j <= hi; j += s) out.push(j);
        if (out[out.length - 1] !== hi) out.push(hi);
        return out;
    };

    // Text made of coloured runs, with subscript compression for sub-cent prices (0.0₄101). Returns drawn width.
    const drawRuns = (ctx: CanvasRenderingContext2D, x: number, y: number, runs: Run[], sz: number, align: 'left' | 'right' | 'center' = 'left') => {
        const segs: { s: string; fs: number; dy: number; r: Run; width: number }[] = [];
        for (const r of runs) for (const p of typeof r.p === 'string' ? [r.p] : r.p) {
            const sub = typeof p !== 'string', s = typeof p === 'string' ? p : p.sub, fs = sub ? sz * 0.72 : sz;
            ctx.font = font(fs, r.w, r.mono);
            segs.push({ s, fs, dy: sub ? sz * 0.28 : 0, r, width: ctx.measureText(s).width });
        }
        const total = segs.reduce((a, g) => a + g.width, 0);
        let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
        ctx.textAlign = 'left';
        for (const g of segs) { ctx.font = font(g.fs, g.r.w, g.r.mono); ctx.fillStyle = g.r.fill; ctx.fillText(g.s, cx, y + g.dy); cx += g.width; }
        return total;
    };
    const axisPrice = (ctx: CanvasRenderingContext2D, x: number, y: number, v: number, step: number, sz: number, align: 'left' | 'right' | 'center', fill: string, w = 400) =>
        m.pct ? drawRuns(ctx, x, y, [{ p: fmtPctTick(v), fill, w, mono: true }], sz, align) : drawRuns(ctx, x, y, [{ p: fmtAxis(v, step), fill, w, mono: true }], sz, align);

    const easeY = (dt_: number) => {
        const [tMin, tMax] = domainOf(m, visibleRange, 0.06, false);
        const y = yRange.current;
        if (!y.ready) { Object.assign(y, { min: tMin, max: tMax, ready: true }); return false; }
        const k = 1 - Math.exp(-Y_EASE * dt_);
        y.min += (tMin - y.min) * k;
        y.max += (tMax - y.max) * k;
        const eps = (tMax - tMin) * 1e-4;
        if (Math.abs(tMin - y.min) < eps && Math.abs(tMax - y.max) < eps) { y.min = tMin; y.max = tMax; return false; }
        return true;
    };

    // ---------- layer 1 ----------
    const traceLine = (ctx: CanvasRenderingContext2D, i: number, idx: number[]) => {
        const L = m.lines[i];
        ctx.beginPath();
        idx.forEach((j, q) => (q ? ctx.lineTo : ctx.moveTo).call(ctx, xOfT(L.t[j]), yOf(L.y[j])));
    };

    const drawPrimary = (ctx: CanvasRenderingContext2D, thr: number) => {
        const Y1 = yBot(), L = m.lines[0], idx = strideIdx(0), xa = xOfT(L.t[idx[0]]), xb = xOfT(L.t[idx[idx.length - 1]]);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (variant === 'heat') {
            // Green above the reference price, amber→red below, hard stop at the reference
            const off = Math.max(0, Math.min(1, (thr - yTop) / (Y1 - yTop)));
            const stroke = ctx.createLinearGradient(0, yTop, 0, Y1);
            stroke.addColorStop(0, dark ? mix(th.pos, '#FFFFFF', 0.25) : th.pos);
            stroke.addColorStop(off, th.pos);
            stroke.addColorStop(off, th.amber);
            stroke.addColorStop(1, th.neg);
            const area = ctx.createLinearGradient(0, yTop, 0, Y1);
            area.addColorStop(0, th.pos + '38');
            area.addColorStop(off, th.pos + '0F');
            area.addColorStop(off, th.neg + '0D');
            area.addColorStop(1, th.neg + '29');
            traceLine(ctx, 0, idx);
            ctx.lineTo(xb, thr);
            ctx.lineTo(xa, thr);
            ctx.closePath();
            ctx.fillStyle = area;
            ctx.fill();
            traceLine(ctx, 0, idx);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 2;
            ctx.stroke();
        } else if (variant === 'hairline') {
            // 1px vertical strokes, one per ~3px, fading down
            const fade = ctx.createLinearGradient(0, yTop, 0, Y1);
            fade.addColorStop(0, A.line + (dark ? 'BF' : '99'));
            fade.addColorStop(1, A.line + '05');
            ctx.strokeStyle = fade;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            let lastX = -Infinity;
            for (const j of idx) {
                const x = xOfT(L.t[j]);
                if (x - lastX < 3) continue;
                lastX = x;
                ctx.moveTo(x, yOf(L.y[j]) + 1.5);
                ctx.lineTo(x, Y1);
            }
            ctx.stroke();
            traceLine(ctx, 0, idx);
            ctx.strokeStyle = A.line;
            ctx.lineWidth = 1.75;
            ctx.stroke();
        } else {
            // Momentum colour: accent while rising, amber while falling
            const mom = ctx.createLinearGradient(xa, 0, Math.max(xb, xa + 1), 0), win = Math.max(1, Math.round(idx.length * 0.05));
            idx.forEach((j, q) => {
                if (q % Math.max(1, Math.round(idx.length / 24)) && q !== idx.length - 1) return;
                const a = L.c[idx[Math.max(0, q - win)]], b = L.c[idx[Math.min(idx.length - 1, q + win)]];
                mom.addColorStop(Math.max(0, Math.min(1, (xOfT(L.t[j]) - xa) / Math.max(1, xb - xa))), mix(th.amber, A.line, Math.max(0, Math.min(1, 0.5 + ((b - a) / a) * 4))));
            });
            traceLine(ctx, 0, idx);
            ctx.lineTo(xb, Y1);
            ctx.lineTo(xa, Y1);
            ctx.closePath();
            ctx.globalAlpha = dark ? 0.22 : 0.16;
            ctx.fillStyle = mom;
            ctx.fill();
            ctx.globalAlpha = 1;
            const minY = Math.min(...idx.map(j => yOf(L.y[j]))), fade = ctx.createLinearGradient(0, minY, 0, Y1);
            fade.addColorStop(0, th.bg + '00');
            fade.addColorStop(1, th.bg);
            ctx.fillStyle = fade;
            ctx.fillRect(xa, minY, xb - xa, Y1 - minY);
            traceLine(ctx, 0, idx);
            ctx.strokeStyle = mom;
            ctx.lineWidth = 3;
            ctx.stroke();
        }
    };

    const drawBackground = () => {
        const ctx = bgCanvasRef.current!.getContext('2d')!;
        const { w, h } = size.current;
        const X1 = x1(), Y1 = yBot();
        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';

        const ref = m.anchor ? m.anchor.v : variant === 'heat' ? m.lines[0].y[0] : undefined;
        const refPrice = m.anchor ? m.anchor.price : m.lines[0].c[0];
        const thr = ref === undefined ? NaN : yOf(ref);

        // Grid + value axis (a tick under the anchor badge is skipped)
        const nt = nice(yRange.current.min, yRange.current.max, 4);
        ctx.lineWidth = 1;
        nt.t.forEach(t => {
            const y = Math.round(yOf(t)) + 0.5;
            if (y < yTop - 2 || y > Y1 + 2) return;
            ctx.strokeStyle = th.grid;
            ctx.setLineDash([2, 4]);
            ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(X1, y); ctx.stroke();
            ctx.setLineDash([]);
            if (!(ref !== undefined && Math.abs(y - thr) < 12)) axisPrice(ctx, X1 + 10, y, t, nt.step, 11, 'left', th.muted);
        });

        // Time axis, calendar-aligned
        const a = m.t0 + viewA() * dt, b = a + span.current.x * dt;
        ctx.font = font(11, 400, true);
        ctx.fillStyle = th.muted;
        ctx.textAlign = 'center';
        timeTicks(a, b, Math.max(2, Math.floor(plotW() / 80))).forEach(tk => {
            const x = xOfT(tk.t);
            if (x >= 20 && x <= X1 - 20) ctx.fillText(tk.label, x, Y1 + 16);
        });

        ctx.save();
        ctx.beginPath();
        ctx.rect(PAD.left, 0, plotW(), h);
        ctx.clip();

        drawPrimary(ctx, thr);

        // Reference line (called/published price; the range start for heat when there is no anchor)
        if (ref !== undefined) {
            ctx.strokeStyle = th.text;
            ctx.globalAlpha = 0.45;
            ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(PAD.left, Math.round(thr) + 0.5); ctx.lineTo(X1, Math.round(thr) + 0.5); ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
        }

        // Comparison series: dashed
        ctx.lineWidth = 1.75;
        ctx.setLineDash([3, 3.5]);
        for (let i = m.lines.length - 1; i >= 1; i--) {
            traceLine(ctx, i, strideIdx(i));
            ctx.strokeStyle = cols[i];
            ctx.stroke();
        }
        ctx.setLineDash([]);

        // Wallet: average buy line, buys as up-triangles under the line, sells as down-triangles above it
        if (m.avgBuy) {
            const y = Math.round(yOf(m.avgBuy.v)) + 0.5;
            ctx.strokeStyle = A.line;
            ctx.lineWidth = 1.25;
            ctx.setLineDash([1.5, 3]);
            ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(X1, y); ctx.stroke();
            ctx.setLineDash([]);
            drawRuns(ctx, X1 - 8, y < yTop + 16 ? y + 12 : y - 12, [{ p: 'Avg buy ', fill: th.muted }, { p: priceParts(m.avgBuy.price), fill: th.text, w: 500 }], 10.5, 'right');
        }
        for (const t of clusterTrades(m, xOfT, 10)) {
            if (t.x < PAD.left - 8 || t.x > X1 + 8) continue;
            const buy = t.kind === 'buy';
            tri(ctx, t.x, yOf(t.v) + (buy ? 1 : -1) * t.size * 0.9, t.size, buy);
            ctx.fillStyle = buy ? th.pos : th.neg;
            ctx.fill();
            ctx.strokeStyle = th.bg;
            ctx.lineWidth = 1.25;
            ctx.stroke();
        }

        // Event pills along the top, shortened when they'd collide, a bare dot if still colliding; the anchor gets the accent
        const evs: { t: number; v: number; label: string; short?: string; acc?: boolean }[] = [
            ...(m.anchor ? [{ t: m.anchor.t, v: m.anchor.v, label: ANCHOR_LABEL[m.anchor.kind], acc: true }] : []), ...m.events,
        ];
        const boxes: number[][] = [];
        ctx.font = font(10.5, 500);
        const fit_ = (lab: string, ex: number) => { const pw = ctx.measureText(lab).width + 16, L = Math.min(ex - 8, X1 - pw); return { pw, L, clash: boxes.some(bx => L < bx[1] + 8 && L + pw > bx[0]) }; };
        evs.forEach(e => {
            const ex = xOfT(e.t);
            if (ex < PAD.left - 4 || ex > X1 + 4) return;
            const ey = yOf(e.v);
            let lab = e.label, f = fit_(lab, ex);
            if (f.clash && e.short) { lab = e.short; f = fit_(lab, ex); }
            if (!f.clash) {
                boxes.push([f.L, f.L + f.pw]);
                ctx.strokeStyle = th.text;
                ctx.globalAlpha = 0.25;
                ctx.lineWidth = 1;
                ctx.beginPath(); ctx.moveTo(Math.round(ex) + 0.5, 25); ctx.lineTo(Math.round(ex) + 0.5, ey - 5); ctx.stroke();
                ctx.globalAlpha = 1;
                ctx.beginPath();
                ctx.roundRect(f.L, 4, f.pw, 20, 10);
                ctx.fillStyle = e.acc ? A.line : th.surface;
                ctx.fill();
                if (!e.acc) { ctx.strokeStyle = th.border; ctx.stroke(); }
                ctx.font = font(10.5, 500);
                ctx.fillStyle = e.acc ? onColor(A.line) : th.text;
                ctx.textAlign = 'left';
                ctx.fillText(lab, f.L + 8, 14);
            }
            ctx.beginPath();
            ctx.arc(ex, ey, 3, 0, Math.PI * 2);
            ctx.fillStyle = th.bg;
            ctx.fill();
            ctx.strokeStyle = th.text;
            ctx.lineWidth = 1.25;
            ctx.stroke();
        });

        // "Called at $x · date" stamp over the data
        if (ref !== undefined && thr > yTop - 20 && thr < Y1 + 20) {
            const since = m.anchor ? stats.since_anchor_pct : null, sinceTxt = since == null ? '' : ` · ${fmtPct(since)} since ${ANCHOR_LABEL[m.anchor!.kind].toLowerCase()}`;
            const runs: Run[] = m.anchor
                ? [{ p: `${ANCHOR_LABEL[m.anchor.kind]} at `, fill: th.muted }, { p: priceParts(m.anchor.price), fill: th.text, w: 500 }, { p: ` · ${fmtStamp(m.anchor.t)}`, fill: th.muted }, ...(since == null ? [] : [{ p: sinceTxt, fill: since >= 0 ? th.pos : th.neg, w: 500 }])]
                : [{ p: 'Range start', fill: th.muted }];
            ctx.font = font(10.5);
            const wid = runs.reduce((acc, r) => acc + ctx.measureText(typeof r.p === 'string' ? r.p : partsText(r.p)).width, 0) + 16;
            const cy = thr > Y1 - 34 ? thr - 17 : thr + 17;
            ctx.beginPath();
            ctx.roundRect(PAD.left + 6, cy - 10, wid, 20, 6);
            ctx.globalAlpha = 0.92;
            ctx.fillStyle = th.bg;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = th.border;
            ctx.lineWidth = 1;
            ctx.stroke();
            drawRuns(ctx, PAD.left + 14, cy, runs, 10.5);
            if (m.anchor) {
                ctx.beginPath();
                ctx.arc(xOfT(m.anchor.t), thr, 4, 0, Math.PI * 2);
                ctx.fillStyle = th.bg;
                ctx.fill();
                ctx.strokeStyle = th.text;
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
        }
        ctx.restore();

        // Reference price badge on the axis (outside the clip)
        if (ref !== undefined && thr > yTop - 10 && thr < Y1 + 10) {
            ctx.beginPath();
            ctx.roundRect(X1 + 4, thr - 10, PAD.right - 6, 20, 6);
            ctx.fillStyle = th.surface;
            ctx.fill();
            ctx.strokeStyle = th.border;
            ctx.lineWidth = 1;
            ctx.stroke();
            if (m.pct) drawRuns(ctx, X1 + 4 + (PAD.right - 6) / 2, thr, [{ p: fmtPct(ref), fill: th.text, w: 500, mono: true }], 10.5, 'center');
            else axisPrice(ctx, X1 + 4 + (PAD.right - 6) / 2, thr, refPrice, nt.step / 10, 10.5, 'center', th.text, 500);
        }
    };

    // ---------- layer 2 ----------
    const drawOverlay = () => {
        const ctx = dynamicCanvasRef.current!.getContext('2d')!;
        const { w, h } = size.current;
        ctx.clearRect(0, 0, w, h);
        if (!mouse.current || drag.current) return;
        const X1 = x1(), p = probe(m, tOfX(mouse.current.x)), hx = xOfT(p.t);
        if (hx < PAD.left || hx > X1) return;

        ctx.strokeStyle = th.text;
        ctx.globalAlpha = 0.2;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(hx) + 0.5, yTop); ctx.lineTo(Math.round(hx) + 0.5, yBot()); ctx.stroke();
        ctx.globalAlpha = 1;
        const ys = m.lines.map(l => yOf(l.y[nearest(l.t, p.t)]));
        ys.forEach((y, i) => {
            ctx.beginPath();
            ctx.arc(hx, y, i ? 3.5 : 4.5, 0, Math.PI * 2);
            ctx.fillStyle = i ? cols[i] : dark ? '#FFFFFF' : th.text;
            ctx.fill();
            ctx.strokeStyle = th.bg;
            ctx.lineWidth = 2;
            ctx.stroke();
        });

        // Table tooltip
        const pctFill = (v: number) => (v >= 0 ? th.pos : th.neg);
        const rows: { dot?: string; lead: string; runs: Run[] }[] = m.pct
            ? p.rows.map(r => ({ dot: cols[r.line], lead: r.label, runs: [{ p: priceParts(r.price), fill: th.text, mono: true, w: 500 }, { p: '  ' + fmtPct(r.pct), fill: pctFill(r.pct), mono: true, w: 500 }] }))
            : [{ lead: `${p.rows[0].label} price`, runs: [{ p: priceParts(p.rows[0].price), fill: th.text, mono: true, w: 500 }] }, { lead: sinceLabel, runs: [{ p: fmtPct(p.rows[0].pct), fill: pctFill(p.rows[0].pct), mono: true, w: 500 }] }];
        const title = data.resolution === 'day' ? `${fmtDay(p.t)}, ${new Date(p.t * 1000).getUTCFullYear()}` : fmtStamp(p.t);
        const rowW = (r: { lead: string; dot?: string; runs: Run[] }) => {
            ctx.font = font(11.5, r.dot ? 500 : 400);
            const lead = ctx.measureText(r.lead).width;
            ctx.font = font(11.5, 500, true);
            return lead + r.runs.reduce((acc, x) => acc + ctx.measureText(typeof x.p === 'string' ? x.p : partsText(x.p)).width, 0) + (r.dot ? 52 : 40);
        };
        const tw = Math.max(168, ...rows.map(rowW)), tH = 38 + rows.length * 18;
        let tx = hx + 14; if (tx + tw > X1) tx = hx - 14 - tw;
        const ty = Math.max(yTop, Math.min(ys[0] - tH - 12, yBot() - tH));
        ctx.beginPath();
        ctx.roundRect(tx, ty, tw, tH, 10);
        ctx.fillStyle = th.surface;
        ctx.fill();
        ctx.strokeStyle = th.border;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = font(12, 600);
        ctx.fillStyle = th.text;
        ctx.fillText(title, tx + 12, ty + 16);
        ctx.beginPath(); ctx.moveTo(tx, ty + 30.5); ctx.lineTo(tx + tw, ty + 30.5); ctx.strokeStyle = th.border; ctx.stroke();
        rows.forEach((r, j) => {
            const yy = ty + 45 + j * 18;
            if (r.dot) { ctx.beginPath(); ctx.arc(tx + 16, yy, 3.5, 0, Math.PI * 2); ctx.fillStyle = r.dot; ctx.fill(); }
            ctx.font = font(11.5, r.dot ? 500 : 400);
            ctx.fillStyle = r.dot ? th.text : th.muted;
            ctx.textAlign = 'left';
            ctx.fillText(r.lead, tx + (r.dot ? 26 : 12), yy);
            drawRuns(ctx, tx + tw - 12, yy, r.runs, 11.5, 'right');
        });
    };

    // ---------- frame loop ----------
    const tick = (now: number) => {
        frame.current = 0;
        const dtSec = Math.min(1 / 30, (now - lastTime.current) / 1000);
        lastTime.current = now;
        let moving = false;
        for (const s of drag.current ? [span.current] : [center.current, span.current]) {
            if (Math.abs(s.to - s.x) > 1e-3 || Math.abs(s.v) > 1e-2) { stepSpring(s, dtSec); moving = true; }
            else { s.x = s.to; s.v = 0; }
        }
        if (easeY(dtSec)) moving = true;
        if (moving || bgDirty.current) { drawBackground(); bgDirty.current = false; }
        drawOverlay();
        if (moving) frame.current = requestAnimationFrame(tick);
    };
    const schedule = (bg = false) => {
        if (bg) bgDirty.current = true;
        if (!frame.current) { lastTime.current = performance.now(); frame.current = requestAnimationFrame(tick); }
    };

    // Any manual zoom/pan clears the highlighted range tab
    const clearRange = () => { if (rangeRef.current !== null) { rangeRef.current = null; setActiveRange(null); } };

    const selectRange = (label: string, secs: number) => {
        rangeRef.current = label;
        setActiveRange(label);
        span.current.to = clampSpan(secs / dt);
        center.current.to = clampCenter(n, span.current.to);   // anchor to the latest data
        schedule(true);
    };

    useEffect(() => {
        center.current = { x: n / 2, v: 0, to: n / 2 };
        span.current = { x: n, v: 0, to: n };
        yRange.current.ready = false;
        rangeRef.current = 'All';
        setActiveRange('All');
        const wrap = wrapRef.current!;

        // next/font exposes the real (hashed) family names as CSS variables; canvas needs the literal name
        const css = getComputedStyle(document.documentElement);
        fonts.current = {
            sans: css.getPropertyValue('--font-geist-sans').trim() || 'sans-serif',
            mono: css.getPropertyValue('--font-geist-mono').trim() || 'monospace',
        };
        document.fonts.ready.then(() => schedule(true));

        const ro = new ResizeObserver(([entry]) => {
            size.current = { w: entry.contentRect.width, h: entry.contentRect.height };
            fit(bgCanvasRef.current!);
            fit(dynamicCanvasRef.current!);
            schedule(true);
        });
        ro.observe(wrap);

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            clearRange();
            const c = center.current, s = span.current;
            if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                const dx = Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, e.deltaX));
                const wanted = c.to + (dx / plotW()) * s.to;
                c.to = clampCenter(wanted, s.to);
                if (wanted !== c.to) bump(c, (wanted - c.to) * 5, s.to);
            } else {
                const dy = Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, e.deltaY));
                const k = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.003));
                const rect = wrap.getBoundingClientRect();
                const anchor = uOf(e.clientX - rect.left);
                const f = (anchor - viewA()) / s.x;
                const wanted = s.to * k;
                s.to = clampSpan(wanted);
                if (wanted !== s.to) bump(s, s.to * (k - 1) * 5, s.to);
                c.to = clampCenter(anchor - s.to * (f - 0.5), s.to);
            }
            schedule(true);
        };
        wrap.addEventListener('wheel', onWheel, { passive: false });

        return () => {
            ro.disconnect();
            wrap.removeEventListener('wheel', onWheel);
            cancelAnimationFrame(frame.current);
            frame.current = 0;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [m, dark, spec.theme.accent, variant]);

    const local = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        center.current.v = 0;
        drag.current = { x: local(e).x, c: center.current.x, t: performance.now() };
        schedule();
    };
    const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        mouse.current = local(e);
        const d = drag.current;
        if (!d) return schedule();
        clearRange();
        const s = span.current.x;
        const raw = d.c - ((mouse.current.x - d.x) / plotW()) * s;
        const bounded = clampCenter(raw, s);
        const next = bounded + rubber(raw - bounded, s);
        const now = performance.now();
        const inst = (next - center.current.x) / (Math.max(1, now - d.t) / 1000);
        center.current.v = 0.8 * inst + 0.2 * center.current.v;
        center.current.x = center.current.to = next;
        d.t = now;
        schedule(true);
    };
    const onPointerUp = () => {
        const d = drag.current;
        if (!d) return;
        const c = center.current;
        if (performance.now() - d.t > 80) c.v = 0;
        c.to = clampCenter(c.x + c.v * FLING, span.current.to);
        drag.current = null;
        schedule(true);
    };

    const price = splitPrice(stats.last);
    const pnl = (v: number) => ({ v: fmtSignedUsd(v), c: v >= 0 ? th.pos : th.neg });
    const statRow: { l: string; v: Part[] | string; c?: string }[] = [
        { l: sinceLabel, v: fmtPct(since), c: since >= 0 ? th.pos : th.neg },
        { l: volumeLabel(spec), v: fmtVolume(stats.volume_24h) },
        m.anchor ? { l: ANCHOR_LABEL[m.anchor.kind], v: `${fmtDay(m.anchor.t)}, ${new Date(m.anchor.t * 1000).getUTCFullYear()}` } : { l: 'Range', v: `${fmtDay(m.t0)} – ${fmtDay(m.t1)}` },
        ...(m.wallet ? [{ l: 'Realized', ...pnl(m.wallet.realized) }, { l: 'Unrealized', ...pnl(m.wallet.unrealized) }] : []),
    ];

    return (
        <div className={embed ? 'w-full h-full flex flex-col select-none tabular-nums' : 'w-full max-w-4xl rounded-2xl border select-none tabular-nums'}
            style={{ background: th.bg, borderColor: th.border, color: th.text, fontFamily: 'var(--font-geist-sans)' }}>
            <div className="px-[22px] pt-[22px]">
                <div className="flex items-baseline justify-between gap-4">
                    <div className="text-base font-medium">{spec.title}</div>
                    {m.lines.length > 1 && (
                        <div className="flex gap-4 text-xs shrink-0" style={{ color: th.muted }}>
                            {m.lines.map((l, i) => (
                                <span key={i} className="flex items-center gap-1.5">
                                    <span className="inline-block w-4 border-t-2" style={{ borderColor: cols[i], borderTopStyle: i ? 'dashed' : 'solid' }} />{l.label}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
                <div className="flex gap-10 mt-4 flex-wrap">
                    <div>
                        <div className="text-xs" style={{ color: th.muted }}>{m.lines.length > 1 ? `${m.lines[0].label} price` : 'Price'}</div>
                        <div className="text-[19px] font-medium tracking-[-0.02em] mt-1.5">
                            <span style={{ color: price.dimHead ? th.dim : th.text }}><Parts p={price.head} /></span>
                            <span style={{ color: price.dimHead ? th.text : th.dim }}><Parts p={price.tail} /></span>
                        </div>
                    </div>
                    {statRow.map(s => (
                        <div key={s.l}>
                            <div className="text-xs" style={{ color: th.muted }}>{s.l}</div>
                            <div className="text-[19px] font-medium tracking-[-0.01em] mt-1.5" style={{ color: s.c }}>{typeof s.v === 'string' ? s.v : <Parts p={s.v} />}</div>
                        </div>
                    ))}
                </div>
                <div className="flex gap-[22px] mt-5" role="tablist">
                    {tabs.map(([label, secs]) => {
                        const act = activeRange === label;
                        return (
                            <button key={label} role="tab" aria-selected={act} onClick={() => selectRange(label, secs)}
                                className="text-[13px] pb-1.5 border-b-2 transition-colors"
                                style={{ color: act ? th.text : th.muted, fontWeight: act ? 500 : 400, borderColor: act ? A.line : 'transparent' }}>
                                {label}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div ref={wrapRef} className={embed ? 'relative flex-1 min-h-40 mx-[22px] mt-2' : 'relative h-72 mx-[22px] mt-2'}>
                <canvas ref={bgCanvasRef} className="absolute inset-0 w-full h-full" />
                <canvas
                    ref={dynamicCanvasRef}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    onPointerLeave={() => { mouse.current = null; schedule(); }}
                    onDoubleClick={() => selectRange('All', Infinity)}
                    className="absolute inset-0 w-full h-full cursor-crosshair active:cursor-grabbing touch-none"
                />
            </div>

            <div className="flex justify-between items-center px-[22px] pb-[18px] pt-3 text-[10.5px]" style={{ color: th.muted }}>
                <span>Data by CoinGecko API</span>
                {wordmark && (
                    <span className="flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color: th.text }}>
                        <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
                            <path d="M1.5 9.5 L6 5 L9 7.5 L14.5 2" fill="none" stroke={A.line} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        plotline
                    </span>
                )}
            </div>
        </div>
    );
}
