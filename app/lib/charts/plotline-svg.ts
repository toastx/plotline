// Static SVG renderer matching PlotlineChart (used by lib/render.ts for PNG/SVG share cards, thumbnails and downloads).
// No CSS variables or HTML elements so `@resvg/resvg-js` rasterizes it identically to the browser chart.
import React from 'react';
import type { ChartData, ChartSpec, LineStyle } from '@plotline/types';
import {
    assertNever, buildModel, fmtDay, fmtPct, fmtSignedUsd, partsText, splitPrice,
} from './model';
import { frame, wrap } from './layout';
import {
    STEP_LOOK, anchorLevel, candleGeometry, geometry, isSeriesVariant, lineRefs, maxPoints, overlays, priceTicks, resolveSeriesStyles, seriesFill, seriesPaths, seriesStroke, thinLine, windowLines,
    type Fill,
} from './plotline';

/** Output size: `W` fixes the width, the height follows from `spec.aspect`. `static` is for resvg (fixed width/height attributes). */
export type Size = { W: number; k: number; card?: boolean; wordmark?: boolean; static?: boolean; id?: string };

const h = React.createElement;
type El = React.ReactElement;

const SANS = "'Geist', sans-serif";
const MONO = "'Geist Mono', monospace";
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

/** The `<defs>` paint for a series fill: the fade as a gradient over the plot's height, dots and hatch as 6px tiles (the hatch turned to run down to the right). */
const fillDef = (f: Fill, id: string, top: number, bottom: number) => f.kind === 'fade'
    ? h('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: top, x2: 0, y2: bottom },
        h('stop', { offset: 0, stopColor: f.color, stopOpacity: f.top }), h('stop', { offset: 1, stopColor: f.color, stopOpacity: f.bottom }))
    : h('pattern', { id, patternUnits: 'userSpaceOnUse', width: 6, height: 6, patternTransform: f.kind === 'hatch' ? 'rotate(-45)' : undefined },
        f.kind === 'dots' ? h('circle', { cx: 3, cy: 3, r: 0.6, fill: f.color, fillOpacity: f.alpha }) : h('rect', { width: 1, height: 6, fill: f.color, fillOpacity: f.alpha }));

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
    const steps = variant === 'steps';   // its readout stacks the % change over a small price, so it sits higher
    const symY = P + (steps ? 36 : 44) * k;
    const priceY = P + (steps ? 57 : 72) * k;
    const priceFs = (compactIcon ? 28 : lines.length > 2 ? 26 : 34) * k;
    let rx = P;
    const shownLines = compactIcon ? lines.slice(0, 2) : lines;
    /** The marker before a readout's label (dot, square, ring or line sample); returns where the label starts. */
    const marker = (color: string, i: number) => {
        switch (variant) {
            case 'layers': add('rect', { x: rx, y: symY - 3.5 * k, width: 7 * k, height: 7 * k, rx: 1.5 * k, fill: color }); return 12 * k;
            case 'steps': add('circle', { cx: rx + 4.5 * k, cy: symY, r: 3.75 * k, fill: 'none', stroke: color, strokeWidth: 1.5 * k }); return 15 * k;
            case 'bench':
                add('line', { x1: rx, x2: rx + 16 * k, y1: symY, y2: symY, stroke: i ? th.tertiary : th.text, strokeWidth: 2 * k, strokeDasharray: i ? `${4 * k} ${3 * k}` : undefined });
                return 24 * k;
            case 'heat': case 'hairline': case 'report': add('circle', { cx: rx + 3.5 * k, cy: symY, r: 3.5 * k, fill: color }); return 12 * k;
            default: return assertNever(variant);
        }
    };
    shownLines.forEach((l, i) => {
        txt(rx + marker(l.color, i), symY, l.label, 12 * k, { w: 500, fill: th.tertiary });
        const sp = splitPrice(l.c[l.c.length - 1]);
        const head = partsText(sp.head), tail = partsText(sp.tail);
        const chg = fmtPct(l.change), chgFill = l.change >= 0 ? th.pos : th.neg;
        if (steps) {
            const fs = (compactIcon || lines.length > 2 ? 26 : 28) * k;
            txt(rx - 1 * k, priceY, chg, fs, { fill: chgFill, ls: `${-0.9 * k}px` });
            txt(rx, priceY + 19 * k, head + tail, 12 * k, { fill: th.tertiary });
            rx += Math.max(tw(chg, fs, 0.54) + 36 * k, 150 * k);
            return;
        }
        add('text', {
            x: rx - 1 * k, y: priceY, fontSize: priceFs, fontWeight: 400, letterSpacing: `${-0.9 * k}px`,
            dominantBaseline: 'central', style: { fontFamily: SANS },
        },
            h('tspan', { fill: sp.dimHead ? th.tertiary : th.text, opacity: sp.dimHead ? 0.55 : 1 }, head),
            h('tspan', { fill: sp.dimHead ? th.text : th.tertiary, opacity: sp.dimHead ? 1 : 0.55 }, tail),
        );
        const pw = tw(head + tail, priceFs, 0.54);
        txt(rx + pw + 10 * k, priceY + 4 * k, chg, 13 * k, { w: 500, fill: chgFill });
        rx += Math.max(pw + tw(chg, 13 * k) + 42 * k, 150 * k);
        if (variant === 'layers' && i < shownLines.length - 1) add('line', { x1: rx - 21 * k, x2: rx - 21 * k, y1: symY - 9 * k, y2: priceY + 14 * k, stroke: th.border });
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
        const { x: px, y: py, w: pw, h: ph } = plot;
        const lh = ph / k;
        // drawn in plot px (what the canvas uses), scaled and moved into place as one group
        const vis = STEP_LOOK[variant] ? lines.map(l => thinLine(l, from, to, maxPoints(variant, pw / k))) : lines;
        const g = geometry(vis, from, to, pw / k, lh, lineRefs(m, lines));
        const paths = seriesPaths(vis, g, variant);
        const fills = lines.map((l, i) => isSeriesVariant(variant) ? seriesFill(variant, i === 0, l.color, th.text) : undefined);
        const o = overlays(m, lines, g);
        const level = anchorLevel(m, lines);
        const ly = level && g.y(level.v);
        const yTicks = m.kind === 'pct' ? g.yTicks : priceTicks(g, lines[0].c[0], lh);
        const start = E.length;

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
            ...fills.flatMap((f, i) => (f ? [fillDef(f, `${uid}-fill${i}`, g.top, g.bottom)] : [])),
        );

        // Gridlines per variant
        if (variant === 'report') {
            add('line', { x1: g.l, x2: g.r, y1: g.top, y2: g.top, stroke: th.border });
            add('line', { x1: g.l, x2: g.r, y1: g.bottom, y2: g.bottom, stroke: th.border });
            g.xTicks.forEach(tk => add('line', { x1: tk.left, x2: tk.left, y1: g.top, y2: g.bottom, stroke: th.border, strokeDasharray: '3 3' }));
        }
        if (variant !== 'hairline' && variant !== 'steps') {
            yTicks.forEach(tk => add('line', { x1: g.l, x2: g.r, y1: tk.top, y2: tk.top, stroke: th.border, strokeDasharray: '2 4' }));
        }
        if (variant !== 'steps') add('line', { x1: g.l, x2: g.r, y1: g.zeroY, y2: g.zeroY, stroke: th.tertiary, strokeOpacity: 0.35, strokeDasharray: '2 4' });

        // Stems (hairline) or area fill (heat / report)
        if (variant === 'hairline') {
            g.stems.forEach(s => add('line', { x1: s.x, x2: s.x, y1: s.y, y2: g.bottom, stroke: `url(#${stemId})`, strokeWidth: 1.5 }));
        } else if (isSeriesVariant(variant)) {
            [...lines.keys()].reverse().forEach(i => { if (fills[i]) add('path', { d: paths[i].area, fill: `url(#${uid}-fill${i})` }); });
        } else {
            add('path', { d: g.areaPath, fill: `url(#${areaId})` });
        }

        // Reference lines: anchor, event pins, avg buy
        if (o.anchor) add('line', { x1: o.anchor.x, x2: o.anchor.x, y1: g.top, y2: g.bottom, stroke: th.orange, strokeWidth: 1.5, strokeDasharray: '4 4' });
        if (ly !== undefined) add('line', { x1: g.l, x2: g.r, y1: ly, y2: ly, stroke: th.orange, strokeDasharray: '4 4' });
        o.events.forEach(ev => add('line', { x1: ev.x, x2: ev.x, y1: 28, y2: ev.y, stroke: th.tertiary, strokeOpacity: 0.6, strokeDasharray: '1 3' }));
        if (o.avg) add('line', { x1: g.l, x2: g.r, y1: o.avg.y, y2: o.avg.y, stroke: th.pos, strokeOpacity: 0.8, strokeDasharray: '6 4' });

        // Series paths (back to front so series 0 sits on top)
        [...lines.keys()].reverse().forEach(i => {
            const s = isSeriesVariant(variant)
                ? { ...seriesStroke(variant, i === 0, lines[i].color, th.text, th.tertiary), opacity: 1 }
                : { color: lines[i].color, width: i ? 1.5 : variant === 'report' ? 2.75 : variant === 'heat' ? 2.25 : 2.5, opacity: i ? 0.68 : 1, dash: lines[i].line === 'dotted' ? [8, 5] : [] };
            add('path', {
                d: paths[i].d, fill: 'none', stroke: s.color, strokeWidth: s.width, strokeOpacity: s.opacity,
                strokeDasharray: s.dash.join(' ') || undefined, strokeLinecap: 'round', strokeLinejoin: 'round',
            });
        });

        o.events.forEach(ev => add('circle', { cx: ev.x, cy: ev.y, r: 4, fill: lines[0].color, stroke: th.bg, strokeWidth: 1.5 }));

        // Peak callout for report
        if (variant === 'report') {
            const peakFlip = g.peak.x - g.l < 72;
            add('circle', { cx: g.peak.x, cy: g.peak.y, r: 4, fill: lines[0].color, stroke: th.bg, strokeWidth: 1.5 });
            txt(peakFlip ? g.peak.x + 8 : g.peak.x - 8, Math.max(g.top + 10, g.peak.y - 10),
                lines.length > 1 ? g.peak.pctLabel : g.peak.rawPrice, 11,
                { w: 500, fill: lines[0].color, a: peakFlip ? 'start' : 'end', mono: true });
        }

        // Wallet trade triangles + avg buy tag
        o.trades.forEach(tr => add('path', { d: tr.d, fill: tr.kind === 'buy' ? th.pos : th.neg, stroke: th.bg, strokeWidth: 1.5, strokeLinejoin: 'round' }));
        if (o.avg) {
            const aw = tw(o.avg.label, 11, 0.6) + 14;
            add('rect', { x: g.l, y: o.avg.y - 10, width: aw, height: 20, rx: 6, fill: th.bg, stroke: th.pos });
            txt(g.l + 7, o.avg.y, o.avg.label, 11, { fill: th.pos, mono: true });
        }

        // Y/X ticks
        if (level && ly !== undefined) txt(g.r - 4, ly - 9, level.label, 11, { fill: th.tertiary, a: 'end', mono: true });
        yTicks.forEach(tk => txt(0, tk.top, tk.label, 11.5, { fill: th.tertiary, mono: true }));
        g.xTicks.forEach(tk => txt(tk.left, lh - 6, tk.label, 11.5, { fill: th.tertiary, a: 'middle', mono: true }));

        // Event pills + anchor pill + since badge
        const pillY = 4, pillH = 22;
        o.events.forEach(ev => {
            if (!ev.pill) return;
            const cx = ev.pill.cx, pw_ = tw(ev.pill.text, 11.5, 0.56) + 26;
            add('rect', { x: cx - pw_ / 2, y: pillY, width: pw_, height: pillH, rx: pillH / 2, fill: th.surface3, stroke: th.border });
            add('circle', { cx: cx - pw_ / 2 + 11, cy: pillY + pillH / 2, r: 3, fill: '#AEB8FE' });
            txt(cx - pw_ / 2 + 19, pillY + pillH / 2, ev.pill.text, 11.5, { w: 500 });
        });
        if (o.anchor) {
            const pw_ = tw(o.anchor.label, 11.5, 0.56) + 24;
            const bx = o.anchor.flip ? o.anchor.labelX - pw_ : o.anchor.labelX;
            add('rect', { x: bx, y: pillY, width: pw_, height: pillH, rx: pillH / 2, fill: th.orange });
            txt(bx + pw_ / 2, pillY + pillH / 2, o.anchor.label, 11.5, { w: 500, fill: th.onOrange, a: 'middle' });
            if (o.anchor.since) {
                const s = o.anchor.since, sw = tw(s.text, 11.5, 0.56) + 22;
                const sx = s.x - sw - 10, sy = s.y - pillH * 1.3;
                add('rect', { x: sx, y: sy, width: sw, height: pillH, rx: pillH / 2, fill: s.up ? th.pos : th.neg });
                txt(sx + sw / 2, sy + pillH / 2, s.text, 11.5, { w: 500, fill: th.bg, a: 'middle' });
            }
        }
        const kids = E.splice(start);
        add('g', { transform: `translate(${px} ${py}) scale(${k})` }, ...kids);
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
