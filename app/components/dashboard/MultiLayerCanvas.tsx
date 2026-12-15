'use client';
// The product chart (embed, share page, builder): the Plotline look on one canvas with wheel zoom, drag pan and a crosshair.
// Geometry comes from lib/charts/plotline.ts, recomputed per frame for the visible window (series rebased at its left edge).
import Image from 'next/image';
import { ChartSpline, Download, Pencil, Sparkles, Wallet } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ChartData, ChartSpec, View } from '@plotline/types';
import { assertNever, buildModel, fmtDay, fmtPct, fmtPrice, fmtSignedUsd, partsText, timeTicks } from '@/lib/charts/model';
import {
    PAD, anchorLevel, anchorPill, candleGeometry, candleSwings, eventPills, fmtHoverDate, geometry, hoverAt, isSeriesVariant, lineRefs, maxPoints, overlays, priceTicks, rangeFrom,
    HEAT_FILL, heatSplit, lineSwings, plainStroke, seriesFill, seriesPaths, seriesStroke, swingMarks, swingPill, thinLine, tooltipPos, visibleRanges, windowLines,
} from '@/lib/charts/plotline';
import CoingeckoCredit from '@/components/charts/CoingeckoCredit';
import { inkVars } from '@/lib/charts/plotline-svg';
import { CARD_W, RATIO } from '@/lib/charts/layout';
import { MAX_TEXT, iso } from '@/lib/spec-edit';
import '@/components/charts/plotline.css';
import { kit, type Kit } from './canvasKit';
import { fitY, useCanvasView, type Frame } from './useCanvasView';

type PlotlineChartProps = {
    spec: ChartSpec;
    data: ChartData;
    /** Show the plotline wordmark in the footer. */
    wordmark?: boolean;
    /** Small pill next to the title, e.g. "Suggested". */
    tag?: string;
    /** Replaces the "since Sep 6" subtitle next to the title. */
    subtitle?: string;
    showTitle?: boolean;
    /** Click on the plot (not a drag) reports the time under the pointer, e.g. to add an annotation there. */
    onPlotClick?: (t: number) => void;
    /** Text for the hint pill next to the hover point, e.g. "Hover to inspect". */
    hoverHint?: string;
    /** Play the arrival: the chart wipes in left to right, the readouts settle. */
    animateIn?: boolean;
    /** Range segmented control (zooms the loaded data) + download button. Default true. */
    showToolbar?: boolean;
    /** Optional content rendered below the plot inside the chart card (e.g. stat panes). */
    belowPlot?: ReactNode;
    /** Makes the title editable in place (a pencil beside it). */
    onTitleChange?: (title: string) => void;
    /** A click on an annotation pill reports the note it shows. */
    onNoteClick?: (note: Note) => void;
    /** Chart id: enables the download button (the PNG card from /api/render). */
    chartId?: string;
    showReadouts?: boolean;
    /** No background and no border, to sit on any page. */
    transparent?: boolean;
    /** Makes the CoinGecko credit a link: `_top` leaves an iframe (the embed), `_blank` opens a tab. Plain text without it (the builder). */
    creditTarget?: '_blank' | '_top';
    /** Filled with a function that reads the view as it is now (visible window and focused series) as a `spec.view`, `undefined` for the default one. */
    viewRef?: { current: (() => View | undefined) | null };
    /** Width cap of the card (default `CARD_W`; `'none'` lets the parent size it). */
    maxWidth?: number | string;
    /** The emphasised series (`null` = none, the % view): fires with the initial value and on every select/deselect. */
    onFocusChange?: (focus: number | null) => void;
};

/** Each mark: a ringed dot and its label in a pill, inside the plot box (as the SVG card draws them). */
function swingDots({ dot, box, text, width }: Kit, pts: { x: number; y: number; high: boolean; label: string }[], g: { l: number; r: number; top: number; bottom: number }, color: string, bg: string, font: string) {
    for (const p of pts) {
        const pl = swingPill(p, width(p.label, font) + 16, g);
        dot(p.x, p.y, 3.5, bg, color, 2);
        box(pl.left, pl.top, pl.w, 20, 6, bg, color);
        text(p.label, pl.left + pl.w / 2, pl.top + 10, font, color, 'center');
    }
}

/** An annotation as the chart knows it: its text and the candle time it sits on. */
export type Note = { label: string; t: number };
const ARRIVE_MS = 900;
const Y_EASE = 14;
const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

export default function MultiLayerCanvas({
    spec, data, wordmark = false, tag, subtitle: subtitleProp, showTitle = true, onPlotClick, onNoteClick, onTitleChange, hoverHint, animateIn = false,
    showToolbar = true, belowPlot, chartId, showReadouts = true, transparent = false, creditTarget, viewRef, maxWidth = CARD_W, onFocusChange,
}: PlotlineChartProps) {
    const m = useMemo(() => buildModel(spec, data), [spec, data]);
    const ranges = useMemo(() => visibleRanges(m), [m]);
    // Open on `spec.view` when saved, otherwise `data.view_from` -> end, while keeping full history for pan/zoom out
    const viewFrom = spec.view?.from ? Date.parse(spec.view.from) / 1000 : undefined, viewTo = spec.view?.to ? Date.parse(spec.view.to) / 1000 : undefined;
    const defaultFrom = Math.min(Math.max(m.t0, m.data.view_from), Math.max(m.t0, m.t1 - m.dt));
    const openFrom = viewFrom !== undefined ? Math.max(m.t0, viewFrom) : defaultFrom;
    const [pickedRange, setPickedRange] = useState<string | undefined>(undefined);
    const [titleEdit, setTitleEdit] = useState<string | null>(null);   // the title as it was when editing began, to restore if it is left empty
    const from = pickedRange ? rangeFrom(m, pickedRange) : openFrom, to = m.t1;
    const lines = useMemo(() => windowLines(m, from), [m, from]);   // % values are fixed per range tab; zoom and pan never rebase them
    const [focus, setFocus] = useState<number | null>(spec.view?.focus ?? null);   // a comparison opens on none: % axis, no emphasis
    const sel = lines.length < 2 ? 0 : focus !== null && focus < lines.length ? focus : null;   // the emphasised series, null = none
    const activeIdx = sel ?? 0;   // what the single-series geometry (area, stems, peak) hangs on
    const activeLine = lines[activeIdx] ?? lines[0];
    const drawOrder = useMemo(() => [...lines.keys()].filter(i => i !== activeIdx).reverse().concat(activeIdx), [lines, activeIdx]);
    const variant = spec.variant ?? 'report';
    const wallet = spec.wallet && m.wallet ? { ...m.wallet, address: spec.wallet.address } : undefined;
    const subtitle = subtitleProp ?? (spec.range.to ? `${fmtDay(from)} – ${fmtDay(to)}` : `since ${fmtDay(from)}`);

    const yRange = useRef({ min: 0, max: 1, ready: false });
    const pills = useRef<{ x: number; y: number; w: number; note: Note }[]>([]);   // where this frame's annotation pills are, for clicks
    const born = useRef(-Infinity);
    const start = { from: (openFrom - m.t0) / m.dt, to: viewTo === undefined ? (m.t1 - m.t0) / m.dt : (viewTo - m.t0) / m.dt };
    const { plotRef, canvasRef, bind, zoomed, kick, fit, window: visible } = useCanvasView({
        m, u0: 0, start, plotX: W => [PAD.l, W - PAD.r], plotY: H => [PAD.t, H - PAD.b, H - PAD.b],
        onClick: onPlotClick || onNoteClick ? (t, x, y) => {
            const hit = pills.current.find(p => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + 24);
            if (hit && onNoteClick) onNoteClick(hit.note); else onPlotClick?.(t);
        } : undefined,
        draw: f => {
            switch (m.kind) {
                case 'candles': return drawCandles(f);
                case 'area': case 'pct': return drawLines(f);
                default: return assertNever(m.kind);
            }
        },
    });

    useEffect(() => {
        yRange.current.ready = false;
        setPickedRange(undefined);
    }, [m, viewFrom]);
    useEffect(() => {
        if (!viewRef) return;
        viewRef.current = () => {
            const { a, b } = visible(), eps = m.dt / 2, view: View = {};
            if (Math.abs(a - defaultFrom) > eps) view.from = iso(a * 1000);
            if (b < m.t1 - eps) view.to = iso(b * 1000);   // a window ending at the live edge keeps following it
            if (lines.length > 1 && sel !== null) view.focus = sel;
            return Object.keys(view).length ? view : undefined;
        };
    });
    useEffect(() => onFocusChange?.(sel), [sel, onFocusChange]);
    useEffect(() => {
        born.current = animateIn ? performance.now() : -Infinity;
        kick();
    }, [animateIn]);   // eslint-disable-line react-hooks/exhaustive-deps

    /** Draws one frame; returns true while the y range or the arrival is still settling. */
    const drawLines = ({ ctx, W, H, a, b, now, dt: dtSec, ptr, dragging, at, y: yAdj }: Frame) => {
        const plot = plotRef.current;
        if (!plot) return false;
        const cs = getComputedStyle(plot);
        const css = (n: string) => cs.getPropertyValue(n).trim();
        const col = (c: string) => (c.startsWith('var(') ? css(c.slice(4, -1)) : c);
        const { seg, box, dot, text, width, pattern } = kit(ctx);
        const k = Math.min(1, (now - born.current) / ARRIVE_MS);
        // The visible slice (one point past each edge) feeds the y range; the values themselves stay those of `lines`.
        // Thinned here, on a fixed index grid, so panning never changes which candles are sampled.
        const vis = lines.map(l => thinLine(l, a, b, maxPoints(variant, W)));
        const inView = (x: number) => x >= a && x <= b;
        let lo = 0, hi = 0;
        for (const v of [...vis.flatMap(l => l.pct), ...lineRefs(m, lines)]) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        const y = yRange.current;
        if (!y.ready) Object.assign(y, { min: lo, max: hi, ready: true });
        const e = 1 - Math.exp(-Y_EASE * dtSec);   // the range glides when it shrinks and opens at once when it must grow
        y.min = Math.min(lo, y.min + (lo - y.min) * e);
        y.max = Math.max(hi, y.max + (hi - y.max) * e);
        const eps = (hi - lo) * 1e-3, settling = Math.abs(lo - y.min) > eps || Math.abs(hi - y.max) > eps;
        const manual = yAdj.s !== 1 || yAdj.d !== 0;   // the user scaled or scrolled y: it overrides the auto range
        const g = geometry(vis, a, b, W, H, [y.min, y.max], activeIdx, manual ? fitY(y.min, y.max, yAdj) : undefined);
        const { thr, off } = heatSplit(m, lines, g, activeIdx);
        const paths = seriesPaths(vis, g, variant, variant === 'heat' ? thr : undefined);   // heat fills out to the split, the others to the plot bottom
        const lastT = lines[0].t[lines[0].t.length - 1];
        const pillFont = `500 12px ${css('--font-sans')}`;
        const o = overlays({ ...m, anchor: m.anchor && inView(m.anchor.t) ? m.anchor : undefined, events: [], trades: m.trades.filter(e => inView(e.t)) }, lines, g);
        const textW = (t: string) => width(t, pillFont), ap = o.anchor && anchorPill(o.anchor, textW);
        const notes = eventPills(m, lines[0], g, ap, inView, textW);
        pills.current = [];

        const ht = dragging ? null : ptr !== null ? at(ptr) : null;
        const h = ht === null ? null : hoverAt(lines, g, ht, activeIdx);

        const hair = css('--border-hairline'), dim = css('--text-tertiary'), bg = css('--bg-canvas'), ink = css('--text-primary');
        const pos = css('--positive'), neg = css('--negative'), surf = css('--surface-3');
        const hl = css('--accent-highlight'), onHl = css('--on-accent-highlight'), accentFill = css('--accent-fill');   // the shared pill: orange on ink, indigo on the orange theme
        const sans = css('--font-sans'), mono = css('--font-mono');
        const level = anchorLevel(m, lines);
        // A date about every 70px of the visible window (not geometry's coarser ~90px ones)
        const xTicks = timeTicks(a, b, Math.max(2, Math.floor((g.r - g.l) / 70))).map(k => ({ left: g.x(k.t), label: k.label })).filter(k => k.left > g.l + 20 && k.left < g.r - 20);
        const yTicks = sel === null || (m.kind === 'pct' && lines.length < 2) ? g.yTicks : priceTicks(g, lines[activeIdx].base, H);   // % with none selected, else round prices of the focused series
        const colors = lines.map(l => col(l.color)), main = sel === null ? ink : colors[sel];
        const heat = variant === 'heat';

        ctx.clearRect(0, 0, W, H);
        ctx.save();
        if (k < 1) { ctx.beginPath(); ctx.rect(0, 0, W * (1 - (1 - k) ** 3), H); ctx.clip(); }   // arrival wipe
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (variant === 'report') {
            seg(g.l, g.top, g.r, g.top, hair);
            seg(g.l, g.bottom, g.r, g.bottom, hair);
            xTicks.forEach(x => seg(x.left, g.top, x.left, g.bottom, hair, [3, 3]));
        }
        if (variant !== 'hairline' && variant !== 'curve') yTicks.forEach(y => seg(g.l, y.top, g.r, y.top, hair, [2, 4]));
        if (variant !== 'curve') seg(g.l, g.zeroY, g.r, g.zeroY, dim, [2, 4], 0.35);

        ctx.save();
        ctx.beginPath(); ctx.rect(g.l, manual ? g.top : 0, g.r - g.l, manual ? g.bottom - g.top : H); ctx.clip();
        const shade = ctx.createLinearGradient(0, g.top, 0, g.bottom);
        if (sel === null && !isSeriesVariant(variant)) {
            // none selected: no fill under any one line
        } else if (variant === 'hairline') {
            shade.addColorStop(0, mix(main, 70)); shade.addColorStop(1, mix(main, 4));
            g.stems.forEach(s => seg(s.x, s.y, s.x, g.bottom, h ? main : shade, [], h ? (s.t >= h.t ? 0.38 : 0.14) : 1, 1.5));
        } else if (heat) {
            // Green above the called price (range start without one), amber to red below, hard stop at the reference
            shade.addColorStop(0, mix(pos, HEAT_FILL.posTop * 100)); shade.addColorStop(off, mix(pos, HEAT_FILL.posSplit * 100));
            shade.addColorStop(off, mix(neg, HEAT_FILL.negSplit * 100)); shade.addColorStop(1, mix(neg, HEAT_FILL.negBottom * 100));
            ctx.fillStyle = shade; ctx.fill(new Path2D(paths[activeIdx].area));
        } else if (isSeriesVariant(variant)) {
            drawOrder.forEach(i => {
                const f = seriesFill(variant, i === sel, colors[i]);
                if (!f) return;
                if (f.kind === 'fade') {
                    const fade = ctx.createLinearGradient(0, g.top, 0, g.bottom);
                    fade.addColorStop(0, mix(f.color, f.top * 100)); fade.addColorStop(1, mix(f.color, f.bottom * 100));
                    ctx.fillStyle = fade;
                } else ctx.fillStyle = pattern(f.kind, f.color, f.alpha);
                ctx.fill(new Path2D(paths[i].area));
            });
        } else {
            shade.addColorStop(0, mix(main, variant === 'report' ? 16 : 26)); shade.addColorStop(1, mix(main, variant === 'report' ? 0 : 2));
            ctx.fillStyle = shade; ctx.fill(new Path2D(g.areaPath));
        }
        if (o.anchor) seg(o.anchor.x, g.top, o.anchor.x, g.bottom, hl, [4, 4], 1, 1.5);
        if (level) seg(g.l, g.y(level.v), g.r, g.y(level.v), hl, [4, 4], 1, 1);
        notes.forEach(n => seg(n.ex, n.y + 24, n.ex, n.ey, dim, [1, 3], 0.6));
        if (o.avg) seg(g.l, o.avg.y, g.r, o.avg.y, pos, [6, 4], 0.8);
        const heatStroke = ctx.createLinearGradient(0, g.top, 0, g.bottom);
        heatStroke.addColorStop(0, pos); heatStroke.addColorStop(off, pos); heatStroke.addColorStop(off, hl); heatStroke.addColorStop(1, neg);
        drawOrder.forEach(i => {   // back to front so the focused series sits on top
            const on = i === sel, lit = on || sel === null;
            const s = isSeriesVariant(variant)
                ? { ...seriesStroke(variant, on, colors[i]), alpha: 1 }
                : { color: heat && lit ? heatStroke : colors[i], ...plainStroke(lit, lines[i].line) };
            ctx.setLineDash(s.dash);
            ctx.strokeStyle = s.color; ctx.lineWidth = s.width; ctx.globalAlpha = s.alpha;
            ctx.stroke(new Path2D(paths[i].d));
        });
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        notes.forEach(n => dot(n.ex, n.ey, 4, colors[0], bg, 1.5));
        if (sel !== null) swingDots(kit(ctx), lineSwings(vis[activeIdx], g, a, b, swingMarks(spec.theme)), g, main, bg, `500 11px ${mono}`);
        if (h) {
            seg(h.hx, g.top, h.hx, g.bottom, main, [], 1, 1.5);
            ctx.globalAlpha = 0.75;
            h.ys.filter(p => sel === null || !p.focus).forEach(p => dot(h.hx, p.y, 3.5, col(p.color)));
            ctx.globalAlpha = 1;
            if (sel !== null) dot(h.hx, h.hy1, 5.5, bg, main, 2);
        }
        o.trades.forEach(tr => {
            const p = new Path2D(tr.d);
            ctx.fillStyle = tr.kind === 'buy' ? pos : neg; ctx.fill(p);
            ctx.strokeStyle = bg; ctx.lineWidth = 1.5; ctx.stroke(p);
        });
        ctx.restore();

        yTicks.forEach(y => text(y.label, 0, y.top, `400 12px ${mono}`, dim));
        xTicks.forEach(x => text(x.label, x.left, H - 8, `400 12px ${mono}`, dim, 'center'));
        notes.forEach(n => {
            pills.current.push({ x: n.left, y: n.y, w: n.w, note: { label: n.e.label, t: n.e.t } });
            box(n.left, n.y, n.w, 24, 12, surf, hair);
            dot(n.left + 13, n.y + 12, 3, accentFill);
            text(n.e.label, n.left + 22, n.y + 12, pillFont, ink);
        });
        if (o.anchor) {
            const { left: x, w: pw } = anchorPill(o.anchor, textW);
            box(x, 4, pw, 24, 12, hl);
            text(o.anchor.label, x + 10, 16, pillFont, onHl);
            const s = o.anchor.since;
            if (s && inView(lastT) && s.y >= g.top && s.y <= g.bottom) {
                const sw = width(s.text, pillFont) + 20;
                box(s.x - 10 - sw, s.y - 31, sw, 24, 12, s.up ? pos : neg);
                text(s.text, s.x - 10 - sw + 10, s.y - 19, pillFont, bg);
            }
        }
        if (level && g.y(level.v) >= g.top && g.y(level.v) <= g.bottom) text(level.label, g.r - 4, g.y(level.v) - 9, `400 11px ${mono}`, dim, 'right');
        if (o.avg && o.avg.y >= g.top && o.avg.y <= g.bottom) {
            const aw = width(o.avg.label, `400 11px ${mono}`) + 14;
            box(g.l, o.avg.y - 10, aw, 20, 6, bg, pos);
            text(o.avg.label, g.l + 7, o.avg.y, `400 11px ${mono}`, pos);
        }
        if (h) {
            const tip = tooltipPos(h.hx, W, h.hy1, H);
            box(tip.left, tip.top, 184, 36 + 24 * h.rows.length, 10, surf, hair);
            text(h.date, tip.left + 12, tip.top + 18, `400 12px ${sans}`, dim);
            h.rows.forEach((r, j) => {
                const y = tip.top + 41 + j * 24;
                dot(tip.left + 15.5, y, 3.5, col(r.color));
                text(r.label, tip.left + 27, y, `500 13px ${sans}`, ink);
                text(r.value, tip.left + 172, y, `400 13px ${mono}`, ink, 'right');
            });
            if (hoverHint) {
                const hw = width(hoverHint, pillFont) + 24, y = Math.min(h.hy1 + 20, g.bottom - 36);
                box(h.hx + 14, y, hw, 28, 14, surf, hair);
                text(hoverHint, h.hx + 26, y + 14, pillFont, css('--text-secondary'));
            }
        }
        ctx.restore();
        return settling || k < 1;
    };

    /** Candles over the full plot; same frame contract as `drawLines`. */
    const drawCandles = ({ ctx, W, H, a, b, now, ptr, dragging, y: yAdj }: Frame) => {
        const plot = plotRef.current;
        if (!plot) return false;
        const cs = getComputedStyle(plot), css = (n: string) => cs.getPropertyValue(n).trim();
        const { seg, box, text } = kit(ctx);
        const k = Math.min(1, (now - born.current) / ARRIVE_MS);
        const manual = yAdj.s !== 1 || yAdj.d !== 0;
        const g = candleGeometry(lines[0], a, b, W, H, m.dt, manual ? (lo, hi) => fitY(lo, hi, yAdj) : undefined);
        const hair = css('--border-hairline'), dim = css('--text-tertiary'), ink = css('--text-primary'), surf = css('--surface-3');
        const pos = css('--positive'), neg = css('--negative'), sans = css('--font-sans'), mono = css('--font-mono');
        const hb = ptr !== null && !dragging && ptr >= g.l && ptr <= g.r ? g.bars.reduce((p, q) => (Math.abs(q.x - ptr) < Math.abs(p.x - ptr) ? q : p)) : undefined;

        ctx.clearRect(0, 0, W, H);
        ctx.save();
        if (k < 1) { ctx.beginPath(); ctx.rect(0, 0, W * (1 - (1 - k) ** 3), H); ctx.clip(); }   // arrival wipe
        ctx.textBaseline = 'middle';
        g.yTicks.forEach(y => seg(g.l, y.top, g.r, y.top, hair, [2, 4]));
        ctx.save();
        ctx.beginPath(); ctx.rect(g.l, g.top, g.r - g.l, g.bottom - g.top); ctx.clip();
        g.bars.forEach(x => {
            const color = x.up ? pos : neg;
            seg(x.x, x.wick[0], x.x, x.wick[1], color);
            ctx.fillStyle = color; ctx.fillRect(x.x - g.bw / 2, x.body[0], g.bw, x.body[1] - x.body[0]);
        });
        swingDots(kit(ctx), candleSwings(g.bars, swingMarks(spec.theme)), g, ink, css('--bg-canvas'), `500 11px ${mono}`);
        if (hb) seg(hb.x, g.top, hb.x, g.bottom, dim, [], 0.6);
        ctx.restore();

        g.yTicks.forEach(y => text(y.label, 0, y.top, `400 12px ${mono}`, dim));
        g.xTicks.forEach(x => text(x.label, x.left, H - 8, `400 12px ${mono}`, dim, 'center'));
        if (hb) {
            const [t, o, hi, lo, c] = hb.c;
            const rows = [['Open', fmtPrice(o)], ['High', fmtPrice(hi)], ['Low', fmtPrice(lo)], ['Close', fmtPrice(c)]];
            const tip = tooltipPos(hb.x, W, hb.body[0], H, 36 + 24 * rows.length);
            box(tip.left, tip.top, 184, 36 + 24 * rows.length, 10, surf, hair);
            text(fmtHoverDate(t), tip.left + 12, tip.top + 18, `400 12px ${sans}`, dim);
            rows.forEach(([label, value], j) => {
                const y = tip.top + 41 + j * 24;
                text(label, tip.left + 12, y, `500 13px ${sans}`, ink);
                text(value, tip.left + 172, y, `400 13px ${mono}`, ink, 'right');
            });
        }
        ctx.restore();
        return k < 1;
    };

    // A range tab picks the data window (the % values rebase to its first close) and eases the view to fill it
    const pick = (r: string) => {
        setPickedRange(r);
        fit((rangeFrom(m, r) - m.t0) / m.dt);
    };

    return (
        <div className={`pl pl-card${transparent ? ' pl-card--clear' : ''}`} data-theme={spec.theme.mode} data-variant={variant}
            style={{ ...inkVars(spec.theme), aspectRatio: RATIO[spec.aspect], maxWidth, marginInline: 'auto' }}>
            <div className="pl-row">
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, minWidth: 0 }}>
                    {showTitle && (titleEdit !== null ? (
                        <input className="pl-title-input" autoFocus aria-label="Title" maxLength={MAX_TEXT} value={spec.title} size={Math.max(8, spec.title.length)}
                            onChange={e => onTitleChange?.(e.target.value)}
                            onBlur={() => { if (!spec.title.trim()) onTitleChange?.(titleEdit); setTitleEdit(null); }}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { onTitleChange?.(titleEdit); setTitleEdit(null); } }} />
                    ) : <span className="pl-title">{spec.title}</span>)}
                    <span className="pl-subtitle">{subtitle}</span>
                    {tag && <span className="pl-tag"><Sparkles size={12} />{tag}</span>}
                    {showTitle && onTitleChange && titleEdit === null && <button type="button" className="pl-edit" aria-label="Edit title" onClick={() => setTitleEdit(spec.title)}><Pencil size={14} /></button>}
                </div>
                {showToolbar && (
                    <div className="pl-tools">
                        {ranges.length > 0 && (
                            <div className="pl-seg" role="group" aria-label="Range">
                                {ranges.map(r => (
                                    <button key={r} type="button" aria-pressed={!zoomed && Math.abs(rangeFrom(m, r) - from) < m.dt / 2} onClick={() => pick(r)}>{r}</button>
                                ))}
                            </div>
                        )}
                        {chartId && <a className="pl-dl" href={`/api/render/${encodeURIComponent(chartId)}?size=card`} download={`${chartId}.png`} aria-label="Download image"><Download size={16} /></a>}
                    </div>
                )}
            </div>

            {showReadouts && <div className={`pl-readouts${animateIn ? ' pl-settle' : ''}`}>
                {lines.map((l, i) => {
                    const body = (
                        <>
                            <span className="pl-sym"><span className="pl-dot" data-on={i === sel || undefined} style={{ '--c': l.color } as CSSProperties} />{l.image && <Image src={l.image} alt="" width={16} height={16} unoptimized />}{l.label}</span>
                            <span className="pl-figures">
                                <span className="pl-price">
                                    <span className="pl-price-dim">{l.price.muted}</span>{l.price.strong}<span className="pl-price-dim">{l.price.tail}</span>
                                </span>
                                <span className="pl-change" style={{ color: l.change >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{fmtPct(l.change)}</span>
                            </span>
                        </>
                    );
                    return lines.length > 1 ? (
                        <button key={l.label} type="button" className="pl-readout pl-readout-btn" aria-pressed={i === sel}
                            data-dim={(sel !== null && i !== sel) || undefined} onClick={() => setFocus(sel === i ? null : i)}>
                            {body}
                        </button>
                    ) : (
                        <div key={l.label} className="pl-readout">{body}</div>
                    );
                })}
                {wallet && (
                    <span className="pl-wallet">
                        <Wallet size={14} />
                        <span>{`${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}`}</span>
                        <span style={{ color: wallet.realized >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{partsText(fmtSignedUsd(wallet.realized))} realized</span>
                        <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                        <span style={{ color: wallet.unrealized >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{partsText(fmtSignedUsd(wallet.unrealized))} unrealized</span>
                    </span>
                )}
            </div>}

            <div className="pl-body">
                <div ref={plotRef} className="pl-plot">
                    <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full cursor-crosshair touch-none" {...bind} />
                </div>
            </div>

            {belowPlot}

            <div className="pl-footer">
                <CoingeckoCredit mode={spec.theme.mode} target={creditTarget} />
                {wordmark && <a className="pl-mark" href="/" target="_top"><ChartSpline size={15} color={activeLine.color} />plotline</a>}
            </div>
        </div>
    );
}
