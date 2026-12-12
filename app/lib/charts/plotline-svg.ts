// Static SVG renderer matching PlotlineChart (used by lib/render.ts for PNG/SVG share cards, thumbnails and downloads).
// No CSS variables or HTML elements so `@resvg/resvg-js` rasterizes it identically to the browser chart.
import React from 'react';
import type { ChartData, ChartSpec, LineStyle } from '@plotline/types';
import {
    assertNever, buildModel, fmtDay, fmtPct, fmtSignedUsd, partsText,
    splitPrice, thin, timeTicks, fmtPctTick, fmtPrice,
} from './model';
import { frame, wrap } from './layout';
import { PAD, anchorLevel, candleGeometry, lineRefs, overlays, priceTicks, resolveSeriesStyles, windowLines, type PlotLine } from './plotline';

/** Output size: `W` fixes the width, the height follows from `spec.aspect`. `static` is for resvg (fixed width/height attributes). */
export type Size = { W: number; k: number; card?: boolean; wordmark?: boolean; static?: boolean; id?: string };

const h = React.createElement;
type El = React.ReactElement;

const SANS = "'Geist', sans-serif";
const MONO = "'Geist Mono', monospace";
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
const tw = (s: string, fs: number, f = 0.57) => s.length * fs * f;

function themeColors(dark: boolean) {
    return dark
        ? {
            bg: '#0E0E11', surface2: '#242429', surface3: '#2C2C32', border: 'rgba(241, 242, 246, 0.12)',
            text: '#F1F2F6', secondary: '#C6C6CE', tertiary: '#8E8E99', pos: '#4CE0B3', neg: '#FF6B8E',
            accentInk: '#AEB8FE', orange: '#FF8600', onOrange: '#27187E',
        }
        : {
            bg: '#FFFFFF', surface2: '#E3E6F5', surface3: '#FFFFFF', border: 'rgba(39, 24, 126, 0.12)',
            text: '#27187E', secondary: '#4B4284', tertiary: '#5B5294', pos: '#16795C', neg: '#B82E52',
            accentInk: '#3E4EC2', orange: '#FF8600', onOrange: '#27187E',
        };
}

const staticColor = (c: string, accentInk: string) => (c === 'var(--accent-ink)' ? accentInk : c);

/** Pure geometry scaled directly by `k` into `(px, py)` so gradients use top-level coordinates. */
function scaledGeometry(
    lines: PlotLine[], from: number, to: number, px: number, py: number, pw: number, ph: number, k: number, refs: readonly number[],
) {
    let mn = 0, mx = 0;
    for (const v of [...lines.flatMap(l => l.pct), ...refs]) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const span = mx - mn || 1;
    const step = STEPS.find(s => span / s <= 4) ?? 20000;
    const lo = mn - span * 0.08, hi = mx + span * 0.04;
    const lw = pw / k, lh = ph / k;
    const l = PAD.l, r = lw - PAD.r, bottom = lh - PAD.b;
    const x = (t: number) => l + ((t - from) / (to - from || 1)) * (r - l);
    const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (bottom - PAD.t);
    const sx = (lx: number) => px + lx * k;
    const sy = (ly: number) => py + ly * k;

    const yTicks: { top: number; label: string }[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) yTicks.push({ top: y(v), label: fmtPctTick(v) });
    const xTicks = timeTicks(from, to, Math.max(2, Math.floor(lw / 90)))
        .map(tk => ({ left: x(tk.t), label: tk.label }))
        .filter(tk => tk.left > l + 24 && tk.left < r - 24);

    const pts = (p: PlotLine) => thin(p.t.length, Math.ceil(lw / 2)).map(j => [sx(x(p.t[j])), sy(y(p.pct[j]))]);
    const pathD = (p: PlotLine) => pts(p).map((q, idx) => `${idx ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('');
    const paths = lines.map(pathD);
    const s1 = lines[0];
    const stems = thin(s1.t.length, Math.max(8, Math.floor((r - l) / 3))).map(j => ({ t: s1.t[j], x: sx(x(s1.t[j])), y: sy(y(s1.pct[j])) }));
    const areaPath = `${paths[0]}L${sx(x(s1.t[s1.t.length - 1])).toFixed(1)} ${sy(bottom).toFixed(1)}L${sx(x(s1.t[0])).toFixed(1)} ${sy(bottom).toFixed(1)}Z`;
    const pk = s1.pct.indexOf(Math.max(...s1.pct));
    const peak = {
        x: sx(x(s1.t[pk])),
        y: sy(y(s1.pct[pk])),
        priceLabel: `${s1.price.muted}${s1.price.strong}${s1.price.tail}`,
        pctLabel: fmtPct(s1.pct[pk]),
        rawPrice: fmtPrice(s1.c[pk]),
    };

    const logicalGeo = { x, y, l, r, top: PAD.t - 8, bottom, zeroY: y(0), yTicks, xTicks, paths, stems, areaPath, peak };
    return { logicalGeo, sx, sy, l: sx(l), r: sx(r), top: sy(PAD.t - 8), bottom: sy(bottom), zeroY: sy(y(0)), yTicks, xTicks, paths, stems, areaPath, peak };
}

/** Static SVG element tree matching `PlotlineChart` in style, colors, line patterns and overlays. */
export function renderPlotlineSvg(spec: ChartSpec, data: ChartData, size: Size): El {
    const dark = spec.theme.mode === 'dark';
    const th = themeColors(dark);
    const { W, k, card, wordmark } = size;
    const { H, plot, aside } = frame(W, spec.aspect, k, !!spec.aside);
    const uid = size.id ?? 'pl';
    const variant = spec.variant ?? 'heat';

    const m = buildModel(spec, data);
    const from = m.t0, to = m.t1;
    const rawLines = windowLines(m, from);
    const styles = resolveSeriesStyles(spec.theme, rawLines.length);
    const lines = rawLines.map((l, i) => ({
        ...l,
        color: staticColor(styles[i]?.color ?? l.color, th.accentInk),
        line: (styles[i]?.line ?? l.line) as LineStyle,
    }));

    const E: El[] = [];
    let key = 0;
    const add = (tag: string, props: Record<string, unknown>, ...children: React.ReactNode[]) => {
        E.push(h(tag, { key: key++, ...props }, ...children));
    };
    const txt = (x: number, y: number, s: string, fs: number, o: { w?: number; fill?: string; a?: string; mono?: boolean; ls?: string; opacity?: number } = {}) => {
        add('text', {
            x, y, fontSize: fs, fontWeight: o.w ?? 400, fill: o.fill ?? th.text, textAnchor: o.a ?? 'start',
            dominantBaseline: 'central', letterSpacing: o.ls, opacity: o.opacity,
            style: { fontFamily: o.mono ? MONO : SANS },
        }, s);
    };

    // Card surface
    add('rect', { x: 0.5, y: 0.5, width: W - 1, height: H - 1, rx: card ? 0 : 16, fill: th.bg, stroke: card ? 'none' : th.border });

    const P = 22 * k;
    const compactIcon = W <= 600 && H >= 500; // 600x600 square icon
    const subtitle = spec.range.to ? `${fmtDay(from)} – ${fmtDay(to)}` : `since ${fmtDay(from)}`;

    // Title row
    const titleY = P + 10 * k;
    txt(P, titleY, spec.title, 15 * k, { w: 500 });
    const titleW = tw(spec.title, 15 * k, 0.56);
    if (P + titleW + 12 * k + tw(subtitle, 13 * k) < W - P) {
        txt(P + titleW + 12 * k, titleY + 0.5 * k, subtitle, 13 * k, { fill: th.tertiary });
    }

    // Readouts row
    const symY = P + 44 * k;
    const priceY = P + 72 * k;
    const priceFs = (compactIcon ? 28 : lines.length > 2 ? 26 : 34) * k;
    let rx = P;
    const shownLines = compactIcon ? lines.slice(0, 2) : lines;
    shownLines.forEach(l => {
        add('circle', { cx: rx + 3.5 * k, cy: symY, r: 3.5 * k, fill: l.color });
        txt(rx + 12 * k, symY, l.label, 12 * k, { w: 500, fill: th.tertiary });
        const sp = splitPrice(l.c[l.c.length - 1]);
        const head = partsText(sp.head), tail = partsText(sp.tail);
        add('text', {
            x: rx - 1 * k, y: priceY, fontSize: priceFs, fontWeight: 400, letterSpacing: `${-0.9 * k}px`,
            dominantBaseline: 'central', style: { fontFamily: SANS },
        },
            h('tspan', { fill: sp.dimHead ? th.tertiary : th.text, opacity: sp.dimHead ? 0.55 : 1 }, head),
            h('tspan', { fill: sp.dimHead ? th.text : th.tertiary, opacity: sp.dimHead ? 1 : 0.55 }, tail),
        );
        const pw = tw(head + tail, priceFs, 0.54);
        const chg = fmtPct(l.change);
        txt(rx + pw + 10 * k, priceY + 4 * k, chg, 13 * k, { w: 500, fill: l.change >= 0 ? th.pos : th.neg });
        rx += Math.max(pw + tw(chg, 13 * k) + 42 * k, 150 * k);
    });

    // Wallet summary pill (right-aligned when there is room)
    if (spec.wallet && m.wallet && !compactIcon) {
        const w = m.wallet;
        const addr = `${spec.wallet.address.slice(0, 4)}…${spec.wallet.address.slice(-4)}`;
        const real = `${partsText(fmtSignedUsd(w.realized))} realized`;
        const unreal = `${partsText(fmtSignedUsd(w.unrealized))} unrealized`;
        const full = `${addr}  ${real} · ${unreal}`;
        const pillW = tw(full, 11.5 * k, 0.6) + 24 * k;
        if (rx < W - P - pillW - 12 * k) {
            const bx = W - P - pillW, by = priceY - 14 * k;
            add('rect', { x: bx, y: by, width: pillW, height: 28 * k, rx: 8 * k, fill: th.surface2, stroke: th.border });
            add('text', { x: bx + 12 * k, y: priceY, fontSize: 11.5 * k, dominantBaseline: 'central', style: { fontFamily: MONO } },
                h('tspan', { fill: th.text }, addr + '  '),
                h('tspan', { fill: w.realized >= 0 ? th.pos : th.neg }, real),
                h('tspan', { fill: th.tertiary }, ' · '),
                h('tspan', { fill: w.unrealized >= 0 ? th.pos : th.neg }, unreal),
            );
        }
    }

    const linePlot = () => {
        // Plot area
        const { x: px, y: py, w: pw, h: ph } = plot;
        const g = scaledGeometry(lines, from, to, px, py, pw, ph, k, lineRefs(m, lines));
        const o = overlays(m, lines, g.logicalGeo);
        const level = anchorLevel(m, lines);
        const yTicks = m.kind === 'pct' ? g.yTicks : priceTicks(g.logicalGeo, lines[0].c[0], ph / k);

        // Gradients
        const areaId = `${uid}-area`, stemId = `${uid}-stem`;
        add('defs', {},
            h('linearGradient', { id: areaId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                h('stop', { offset: 0, stopColor: lines[0].color, stopOpacity: variant === 'report' ? 0.16 : 0.26 }),
                h('stop', { offset: 1, stopColor: lines[0].color, stopOpacity: variant === 'report' ? 0 : 0.02 }),
            ),
            h('linearGradient', { id: stemId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                h('stop', { offset: 0, stopColor: lines[0].color, stopOpacity: 0.5 }),
                h('stop', { offset: 1, stopColor: lines[0].color, stopOpacity: 0.04 }),
            ),
        );

        // Gridlines per variant
        if (variant === 'report') {
            add('line', { x1: g.l, x2: g.r, y1: g.top, y2: g.top, stroke: th.border });
            add('line', { x1: g.l, x2: g.r, y1: g.bottom, y2: g.bottom, stroke: th.border });
            g.xTicks.forEach(tk => {
                const x = g.sx(tk.left);
                add('line', { x1: x, x2: x, y1: g.top, y2: g.bottom, stroke: th.border, strokeDasharray: `${3 * k} ${3 * k}` });
            });
        }
        if (variant !== 'hairline') {
            yTicks.forEach(tk => {
                const y = g.sy(tk.top);
                add('line', { x1: g.l, x2: g.r, y1: y, y2: y, stroke: th.border, strokeDasharray: `${2 * k} ${4 * k}` });
            });
        }
        add('line', { x1: g.l, x2: g.r, y1: g.zeroY, y2: g.zeroY, stroke: th.tertiary, strokeOpacity: 0.35, strokeDasharray: `${2 * k} ${4 * k}` });

        // Stems (hairline) or area fill (heat / report)
        if (variant === 'hairline') {
            g.stems.forEach(s => {
                add('line', { x1: s.x, x2: s.x, y1: s.y, y2: g.bottom, stroke: `url(#${stemId})`, strokeWidth: 1.5 * k });
            });
        } else {
            add('path', { d: g.areaPath, fill: `url(#${areaId})` });
        }

        // Reference lines: anchor, event pins, avg buy
        if (o.anchor) {
            const ax = g.sx(o.anchor.x);
            add('line', { x1: ax, x2: ax, y1: g.top, y2: g.bottom, stroke: th.orange, strokeWidth: 1.5 * k, strokeDasharray: `${4 * k} ${4 * k}` });
        }
        if (level) {
            const ly = g.sy(g.logicalGeo.y(level.v));
            add('line', { x1: g.l, x2: g.r, y1: ly, y2: ly, stroke: th.orange, strokeWidth: k, strokeDasharray: `${4 * k} ${4 * k}` });
        }
        o.events.forEach(ev => {
            const ex = g.sx(ev.x), ey = g.sy(ev.y);
            add('line', { x1: ex, x2: ex, y1: g.sy(28), y2: ey, stroke: th.tertiary, strokeOpacity: 0.6, strokeDasharray: `${1 * k} ${3 * k}` });
        });
        if (o.avg) {
            const ay = g.sy(o.avg.y);
            add('line', { x1: g.l, x2: g.r, y1: ay, y2: ay, stroke: th.pos, strokeOpacity: 0.8, strokeWidth: k, strokeDasharray: `${6 * k} ${4 * k}` });
        }

        // Series paths (back to front so series 0 sits on top)
        const dashOf = (line: LineStyle) => (line === 'dotted' ? `${8 * k} ${5 * k}` : undefined);
        [...lines.keys()].reverse().forEach(i => {
            add('path', {
                d: g.paths[i], fill: 'none', stroke: lines[i].color,
                strokeWidth: (i ? 1.5 : variant === 'report' ? 2.75 : variant === 'heat' ? 2.25 : 2.5) * k,
                strokeOpacity: i ? 0.68 : 1,
                strokeDasharray: dashOf(lines[i].line), strokeLinecap: 'round', strokeLinejoin: 'round',
            });
        });

        o.events.forEach(ev => {
            add('circle', { cx: g.sx(ev.x), cy: g.sy(ev.y), r: 4 * k, fill: lines[0].color, stroke: th.bg, strokeWidth: 1.5 * k });
        });

        // Peak callout for report
        if (variant === 'report') {
            const peakFlip = g.peak.x - g.l < 72 * k;
            add('circle', { cx: g.peak.x, cy: g.peak.y, r: 4 * k, fill: lines[0].color, stroke: th.bg, strokeWidth: 1.5 * k });
            txt(peakFlip ? g.peak.x + 8 * k : g.peak.x - 8 * k, Math.max(g.top + 10 * k, g.peak.y - 10 * k),
                lines.length > 1 ? g.peak.pctLabel : g.peak.rawPrice, 11 * k,
                { w: 500, fill: lines[0].color, a: peakFlip ? 'start' : 'end', mono: true });
        }

        // Wallet trade triangles + avg buy tag
        o.trades.forEach(tr => {
            // Re-evaluate scaled path by extracting logical coordinates or scaling trade points directly
            const scaledD = tr.d.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_, xStr, yStr) => `${g.sx(Number(xStr)).toFixed(1)} ${g.sy(Number(yStr)).toFixed(1)}`);
            add('path', { d: scaledD, fill: tr.kind === 'buy' ? th.pos : th.neg, stroke: th.bg, strokeWidth: 1.5 * k, strokeLinejoin: 'round' });
        });
        if (o.avg) {
            const ay = g.sy(o.avg.y), aw = tw(o.avg.label, 11 * k, 0.6) + 14 * k;
            add('rect', { x: g.l, y: ay - 10 * k, width: aw, height: 20 * k, rx: 6 * k, fill: th.bg, stroke: th.pos });
            txt(g.l + 7 * k, ay, o.avg.label, 11 * k, { fill: th.pos, mono: true });
        }

        // Y/X ticks
        if (level) txt(g.r - 4 * k, g.sy(g.logicalGeo.y(level.v)) - 9 * k, level.label, 11 * k, { fill: th.tertiary, a: 'end', mono: true });
        yTicks.forEach(tk => txt(px, g.sy(tk.top), tk.label, 11.5 * k, { fill: th.tertiary, mono: true }));
        g.xTicks.forEach(tk => txt(g.sx(tk.left), py + ph - 6 * k, tk.label, 11.5 * k, { fill: th.tertiary, a: 'middle', mono: true }));

        // Event pills + anchor pill + since badge
        const pillY = g.sy(4), pillH = 22 * k;
        o.events.forEach(ev => {
            if (!ev.pill) return;
            const cx = g.sx(ev.pill.cx), pw_ = tw(ev.pill.text, 11.5 * k, 0.56) + 26 * k;
            add('rect', { x: cx - pw_ / 2, y: pillY, width: pw_, height: pillH, rx: pillH / 2, fill: th.surface3, stroke: th.border });
            add('circle', { cx: cx - pw_ / 2 + 11 * k, cy: pillY + pillH / 2, r: 3 * k, fill: '#AEB8FE' });
            txt(cx - pw_ / 2 + 19 * k, pillY + pillH / 2, ev.pill.text, 11.5 * k, { w: 500 });
        });
        if (o.anchor) {
            const pw_ = tw(o.anchor.label, 11.5 * k, 0.56) + 24 * k;
            const bx = o.anchor.flip ? g.sx(o.anchor.labelX) - pw_ : g.sx(o.anchor.labelX);
            add('rect', { x: bx, y: pillY, width: pw_, height: pillH, rx: pillH / 2, fill: th.orange });
            txt(bx + pw_ / 2, pillY + pillH / 2, o.anchor.label, 11.5 * k, { w: 500, fill: th.onOrange, a: 'middle' });
            if (o.anchor.since) {
                const s = o.anchor.since, sw = tw(s.text, 11.5 * k, 0.56) + 22 * k;
                const sx_ = g.sx(s.x) - sw - 10 * k, sy_ = g.sy(s.y) - pillH * 1.3;
                add('rect', { x: sx_, y: sy_, width: sw, height: pillH, rx: pillH / 2, fill: s.up ? th.pos : th.neg });
                txt(sx_ + sw / 2, sy_ + pillH / 2, s.text, 11.5 * k, { w: 500, fill: th.bg, a: 'middle' });
            }
        }
    };

    const candlePlot = () => {
        const { x: px, y: py, w: pw, h: ph } = plot;
        const g = candleGeometry(lines[0], from, to, pw / k, ph / k, m.dt);
        const label = (x: number, y: number, s: string, anchor?: string) =>
            h('text', { x, y, fontSize: 11.5, fill: th.tertiary, textAnchor: anchor, dominantBaseline: 'central', style: { fontFamily: MONO } }, s);
        // drawn in plot px (what the canvas uses), scaled and moved into place as one group
        add('g', { transform: `translate(${px} ${py}) scale(${k})` },
            ...g.yTicks.flatMap(tk => [h('line', { x1: g.l, x2: g.r, y1: tk.top, y2: tk.top, stroke: th.border, strokeDasharray: '2 4' }), label(0, tk.top, tk.label)]),
            ...g.xTicks.map(tk => label(tk.left, ph / k - 6, tk.label, 'middle')),
            ...g.bars.flatMap(b => {
                const color = b.up ? th.pos : th.neg, x = b.x - g.bw / 2;
                return [
                    h('line', { x1: b.x, x2: b.x, y1: b.wick[0], y2: b.wick[1], stroke: color }),
                    h('rect', { x, y: b.body[0], width: g.bw, height: b.body[1] - b.body[0], fill: color }),
                ];
            }),
        );
    };
    switch (m.kind) {
        case 'candles': candlePlot(); break;
        case 'area': case 'pct': linePlot(); break;
        default: assertNever(m.kind);
    }

    if (aside && spec.aside) {
        const fs = 13 * k, lineH = 20 * k;
        wrap(spec.aside, Math.floor(aside.w / (fs * 0.57))).slice(0, Math.floor(aside.h / lineH))
            .forEach((line, i) => txt(aside.x, aside.y + lineH * (i + 0.5), line, fs, { fill: th.secondary }));
    }

    // Footer
    const footY = H - P + 2 * k;
    txt(P, footY, 'Data by CoinGecko', 11.5 * k, { fill: th.tertiary, mono: true });
    if (wordmark) {
        const markTxt = 'plotline', mw = tw(markTxt, 13 * k, 0.55);
        txt(W - P, footY, markTxt, 13 * k, { w: 500, a: 'end', ls: `${-0.3 * k}px` });
        const mx = W - P - mw - 18 * k, my = footY;
        add('path', {
            d: `M${mx},${my + 3.5 * k}L${mx + 4.5 * k},${my - 1 * k}L${mx + 8 * k},${my + 1.5 * k}L${mx + 12.5 * k},${my - 4 * k}`,
            fill: 'none', stroke: lines[0].color, strokeWidth: 1.75 * k, strokeLinecap: 'round', strokeLinejoin: 'round',
        });
    }

    return h('svg', {
        viewBox: `0 0 ${W} ${H}`,
        xmlns: 'http://www.w3.org/2000/svg',
        ...(size.static ? { width: W, height: H } : {}),
        style: { fontFamily: SANS },
    }, ...E);
}
