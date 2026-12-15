// Static SVG renderer matching PlotlineChart (used by lib/render.ts for PNG/SVG share cards, thumbnails and downloads).
// No CSS variables or HTML elements so `@resvg/resvg-js` rasterizes it identically to the browser chart.
import React from 'react';
import type { ChartData, ChartSpec, LineStyle, Theme, ThemeMode, Variant } from '@plotline/types';
import {
    assertNever, buildModel, fmtDay, fmtPct, fmtSignedUsd, partsText, timeTicks,
} from './model';
import { COINGECKO_LOGO, COINGECKO_LOGO_RATIO, logoVariant } from './coingecko-logo';
import { CARD, flow, frame, heightFor } from './layout';
import { plainMarkdown } from '../markdown';
import { baseline, textWidth, wrapText } from './text-width';
import {
    HEAT_FILL, anchorLevel, anchorPill, candleGeometry, candleSwings, eventPills, geometry, heatSplit, isSeriesVariant, lineRefs, lineSwings, maxPoints, overlays, plainStroke, priceTicks, resolveSeriesStyles, seriesFill, seriesPaths, seriesStroke, swingMarks, swingPill, thinLine, windowLines,
    type Fill,
} from './plotline';

/** Output size: `W` fixes the width, the height follows from `spec.aspect`. `static` is for resvg (fixed width/height attributes). */
export type Size = { W: number; k: number; card?: boolean; wordmark?: boolean; static?: boolean; id?: string };

const h = React.createElement;
type El = React.ReactElement;

const SANS = "'Plus Jakarta Sans', sans-serif";
const TABULAR = "'Plus Jakarta Sans Tabular', 'Plus Jakarta Sans', sans-serif";   // the same face with tabular digits (`tabular-nums`), as its own family for resvg
const MONO = "'Geist Mono', monospace";

/** The card's colours per theme: the same values as the `--*` tokens of app/tokens.css (a test keeps them in step). `hl` is the shared/published highlight, `fill` the accent fill. */
const PALETTES = {
    dark: {
        bg: '#0E0E11', surface2: '#242429', surface3: '#2C2C32', border: 'rgba(241, 242, 246, 0.12)',
        text: '#F1F2F6', secondary: '#C6C6CE', tertiary: '#8E8E99', pos: '#4CE0B3', neg: '#FF6B8E',
        accentInk: '#AEB8FE', hl: '#FF8600', onHl: '#27187E', fill: '#AEB8FE',
    },
    light: {
        bg: '#FFFFFF', surface2: '#E3E6F5', surface3: '#FFFFFF', border: 'rgba(39, 24, 126, 0.12)',
        text: '#27187E', secondary: '#4B4284', tertiary: '#5B5294', pos: '#16795C', neg: '#B82E52',
        accentInk: '#3E4EC2', hl: '#FF8600', onHl: '#27187E', fill: '#AEB8FE',
    },
    ink: {
        bg: '#18181C', surface2: '#26262C', surface3: '#2E2E35', border: 'rgba(255, 134, 0, 0.2)',
        text: '#FF8600', secondary: '#E67E00', tertiary: '#D07800', pos: '#4CE0B3', neg: '#FF6B8E',
        accentInk: '#FFA94D', hl: '#FF8600', onHl: '#18181C', fill: '#FF8600',
    },
    orange: {
        bg: '#FF8600', surface2: '#FFA040', surface3: '#FFB257', border: 'rgba(39, 24, 126, 0.28)',
        text: '#27187E', secondary: '#2F2085', tertiary: '#35268E', pos: '#05462D', neg: '#760A28',
        accentInk: '#27187E', hl: '#27187E', onHl: '#FF8600', fill: '#27187E',
    },
    classic: {
        bg: '#FFFFFF', surface2: '#F0F3FA', surface3: '#FFFFFF', border: 'rgba(19, 23, 34, 0.1)',
        text: '#131722', secondary: '#434651', tertiary: '#6A6D78', pos: '#00796B', neg: '#D32F2F',
        accentInk: '#2962FF', hl: '#2962FF', onHl: '#FFFFFF', fill: '#2962FF',
    },
} satisfies Record<ThemeMode, Record<string, string>>;

/** `a` moved `t` (0..1) of the way to `b`, both `#RRGGBB`. */
const mixHex = (a: string, b: string, t: number) => `#${[1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
/** The card's colours; the ink theme takes its picked `ink` (a `#RRGGBB`) for text, borders and pills instead of orange. */
export const themeColors = (mode: ThemeMode, ink?: string) => {
    if (mode !== 'ink' || !ink) return PALETTES[mode];
    const [r, g, b] = [1, 3, 5].map(i => parseInt(ink.slice(i, i + 2), 16));
    return {
        ...PALETTES.ink, border: `rgba(${r}, ${g}, ${b}, 0.2)`, text: ink, secondary: mixHex(ink, '#18181C', 0.1), tertiary: mixHex(ink, '#18181C', 0.18),
        accentInk: mixHex(ink, '#FFFFFF', 0.3), hl: ink, fill: ink,
    };
};
/** The CSS tokens a picked ink colour overrides on the live card (`.pl`), from the same palette as the SVG. */
export const inkVars = (theme: Theme): Record<string, string> | undefined => {
    if (theme.mode !== 'ink' || !theme.ink) return undefined;
    const t = themeColors('ink', theme.ink);
    return {
        '--text-primary': t.text, '--text-secondary': t.secondary, '--text-tertiary': t.tertiary, '--border-hairline': t.border, '--border-strong': t.text,
        '--accent-fill': t.fill, '--accent-highlight': t.hl, '--accent-ink': t.accentInk,
    };
};

const staticColor = (c: string, accentInk: string) => (c === 'var(--accent-ink)' ? accentInk : c);

/** The `<defs>` paint for a series fill: the fade as a gradient over the plot's height, dots and hatch as 6px tiles (the hatch turned to run down to the right). */
const fillDef = (f: Fill, id: string, top: number, bottom: number) => f.kind === 'fade'
    ? h('linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 0, y1: top, x2: 0, y2: bottom },
        h('stop', { offset: 0, stopColor: f.color, stopOpacity: f.top }), h('stop', { offset: 1, stopColor: f.color, stopOpacity: f.bottom }))
    : h('pattern', { id, patternUnits: 'userSpaceOnUse', width: 6, height: 6, patternTransform: f.kind === 'hatch' ? 'rotate(-45)' : undefined },
        f.kind === 'dots' ? h('circle', { cx: 3, cy: 3, r: 0.6, fill: f.color, fillOpacity: f.alpha }) : h('rect', { width: 1, height: 6, fill: f.color, fillOpacity: f.alpha }));

/** Static SVG element tree of the builder's card: the same rows, type, markers, pills and footer as the canvas card, so a PNG is that card. The only thing missing is its interactive toolbar. */
export function renderPlotlineSvg(spec: ChartSpec, data: ChartData, size: Size): El {
    const th = themeColors(spec.theme.mode, spec.theme.ink);
    const { W, k, card, wordmark } = size;
    const H = heightFor(W, spec.aspect);
    const uid = size.id ?? 'pl';
    const variant = spec.variant ?? 'report';

    const m = buildModel(spec, data);
    // The window the sharer was looking at (`spec.view`); the lines rebase at its start, like a range tab on the canvas
    const stamp = (iso?: string) => (iso ? Date.parse(iso) / 1000 : undefined);
    const vFrom = stamp(spec.view?.from), vTo = stamp(spec.view?.to);
    const from = Math.min(Math.max(m.t0, vFrom ?? m.data.view_from), Math.max(m.t0, m.t1 - m.dt));
    const to = Math.max(Math.min(m.t1, vTo ?? m.t1), Math.min(m.t1, from + m.dt));
    const inView = (t: number) => t >= from && t <= to;
    const rawLines = windowLines(m, from);
    const styles = resolveSeriesStyles(spec.theme, rawLines.length);
    const lines = rawLines.map((l, i) => ({
        ...l,
        color: variant === 'heat' ? th.text : staticColor(styles[i]?.color ?? l.color, th.accentInk),
        line: (styles[i]?.line ?? l.line) as LineStyle,
    }));
    const picked = spec.view?.focus ?? null;   // as on the canvas: a comparison with no focus has none selected (% axis, no emphasis)
    const sel = lines.length < 2 ? 0 : picked !== null && picked < lines.length ? picked : null;
    const focus = sel ?? 0;   // what the single-series geometry (area, stems, peak) hangs on
    const drawOrder = [...lines.keys()].filter(i => i !== focus).reverse().concat(focus);   // back to front: the focused series on top

    const E: El[] = [];
    let key = 0;
    const add = (tag: string, props: Record<string, unknown>, ...children: React.ReactNode[]) => {
        E.push(h(tag, { key: key++, ...props }, ...children));
    };
    /** Text at (x, y): `y` is the middle of the line, or the baseline with `base`. */
    const txt = (x: number, y: number, s: string, fs: number, o: { w?: number; fill?: string; a?: string; mono?: boolean; tabular?: boolean; ls?: number; opacity?: number; base?: boolean } = {}) => {
        add('text', {
            x, y: o.base ? y : y - fs * 0.07, fontSize: fs, fontWeight: o.w ?? 400, fill: o.fill ?? th.text, textAnchor: o.a ?? 'start',
            dominantBaseline: o.base ? undefined : 'central', letterSpacing: o.ls, opacity: o.opacity,
            style: { fontFamily: o.mono ? MONO : o.tabular ? TABULAR : SANS },
        }, s);
    };
    /** Takes what `build` drew since now into one group; `transform` is the group's. */
    const group = (props: Record<string, unknown>, build: () => void) => {
        const start = E.length;
        build();
        add('g', props, ...E.splice(start));
    };
    const icon = (x: number, y: number, size_: number, color: string, ...paths: string[]) =>
        add('g', { transform: `translate(${x} ${y}) scale(${size_ / 24})`, fill: 'none', stroke: color, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }, ...paths.map(d => h('path', { d })));

    // Card surface
    add('rect', { x: 0.5, y: 0.5, width: W - 1, height: H - 1, rx: card ? 0 : 16, fill: th.bg, stroke: card ? 'none' : th.border });

    // ---------- header, in CSS px like the card's own CSS: title row, note, readouts (+ wallet pill) ----------
    const x0 = CARD.border + CARD.padX, iw = W / k - 2 * x0, top0 = CARD.border + CARD.padTop;
    const curve = variant === 'curve';   // its readout stacks the % change over a small price
    const markerW = { heat: 7, hairline: 7, report: 7, layers: 7, curve: 9, bench: 16 } satisfies Record<Variant, number>;
    const items = lines.map(l => {
        const symW = markerW[variant] + 8 + (l.image ? 24 : 0) + textWidth(l.label, 12, 500), price = l.price.muted + l.price.strong + l.price.tail, chg = fmtPct(l.change);
        const figW = curve ? Math.max(textWidth(chg, 36, 400, true, -1), textWidth(price, 14, 400, true))
            : textWidth(price, 40, 400, true, -1.2) + 12 + textWidth(chg, 14, 500, true);
        return { w: Math.max(symW, figW), h: 22 + (curve ? 64 : 44) };
    });
    const wal = spec.wallet && m.wallet ? {
        addr: `${spec.wallet.address.slice(0, 4)}…${spec.wallet.address.slice(-4)}`,
        real: `${partsText(fmtSignedUsd(m.wallet.realized))} realized`, unreal: `${partsText(fmtSignedUsd(m.wallet.unrealized))} unrealized`,
    } : undefined;
    const mono = (s: string) => s.length * 7.2;   // Geist Mono at 12px
    const pill = wal ? { w: 2 + 24 + 14 + 8 + mono(wal.addr) + 8 + mono(wal.real) + 8 + mono('·') + 8 + mono(wal.unreal), h: 30 } : undefined;
    const noteLines = spec.aside ? wrapText(plainMarkdown(spec.aside), iw - 26, s => textWidth(s, 14)) : [];
    const noteH = Math.max(20, noteLines.length * 20);
    const noteY = top0 + CARD.titleH + CARD.gap, readY = noteY + (noteLines.length ? noteH + CARD.gap : 0);
    const rows = flow(items, pill, iw);
    const { plot } = frame(W, spec.aspect, k, readY + rows.height - top0);

    group({ transform: `scale(${k})` }, () => {
        // Title row: the title (cut with an ellipsis when it would crowd the subtitle) and, on the same baseline, the subtitle
        const subtitle = spec.range.to ? `${fmtDay(from)} – ${fmtDay(m.t1)}` : `since ${fmtDay(from)}`;
        const titleBase = top0 + 4 + baseline(24, 16), subW = 12 + textWidth(subtitle, 14);
        const tw16 = (s: string) => textWidth(s, 16, 500, false, -0.2);
        let title = spec.title;
        if (tw16(title) + subW > iw) { while (title.length > 1 && tw16(`${title}…`) + subW > iw) title = title.slice(0, -1); title += '…'; }
        txt(x0, titleBase, title, 16, { w: 500, ls: -0.2, base: true });
        txt(x0 + tw16(title) + 12, titleBase, subtitle, 14, { fill: th.tertiary, base: true });

        // Note: the aside, under an align-left icon
        if (noteLines.length) {
            icon(x0, noteY + (noteH - 16) / 2, 16, th.secondary, 'M21 5H3', 'M15 12H3', 'M17 19H3');
            noteLines.forEach((line, i) => txt(x0 + 26, noteY + i * 20 + baseline(20, 14), line, 14, { fill: th.secondary, base: true }));
        }

        // Readouts: marker and label over the price and its change; with several series the focused one is lit and the rest dimmed
        lines.forEach((l, i) => {
            const b = rows.items[i], bx = x0 + b.x, by = readY + b.y, on = i === sel, many = lines.length > 1;
            if (many && on) add('rect', { x: bx - 12, y: by - 8, width: b.w + 24, height: b.h + 16, rx: 12, fill: th.surface2 });
            if (variant === 'layers' && i) add('line', { x1: bx - 24, x2: bx - 24, y1: by, y2: by + b.h, stroke: th.border });
            group({ opacity: many && sel !== null && !on ? 0.56 : undefined }, () => {
                const cy = by + 8;
                switch (variant) {
                    case 'layers': add('rect', { x: bx, y: cy - 3.5, width: 7, height: 7, rx: 2, fill: l.color }); break;
                    case 'curve': add('circle', { cx: bx + 4.5, cy, r: 3.75, fill: 'none', stroke: l.color, strokeWidth: 1.5 }); break;
                    case 'bench': add('line', { x1: bx, x2: bx + 16, y1: cy, y2: cy, stroke: l.color, strokeWidth: 2, strokeDasharray: on ? undefined : '4 3' }); break;
                    case 'heat': case 'hairline': case 'report': add('circle', { cx: bx + 3.5, cy, r: 3.5, fill: l.color }); break;
                    default: assertNever(variant);
                }
                const lx = bx + markerW[variant] + 8;
                if (l.image) {   // the token's logo, round
                    add('clipPath', { id: `${uid}-logo${i}` }, h('circle', { cx: lx + 8, cy, r: 8 }));
                    add('image', { href: l.image, x: lx, y: cy - 8, width: 16, height: 16, clipPath: `url(#${uid}-logo${i})` });
                }
                txt(lx + (l.image ? 24 : 0), by + baseline(16, 12), l.label, 12, { w: 500, fill: th.tertiary, base: true });
                const chg = fmtPct(l.change), chgFill = l.change >= 0 ? th.pos : th.neg, parts = l.price;
                // the price: muted head or tail dimmed (tertiary at 55%), the rest in the ink
                const priceText = (y: number, fs: number, ls: number, ink: string) => add('text', { x: bx, y, fontSize: fs, fontWeight: 400, letterSpacing: ls, style: { fontFamily: TABULAR } },
                    h('tspan', { fill: th.tertiary, fillOpacity: 0.55 }, parts.muted), h('tspan', { fill: ink }, parts.strong), h('tspan', { fill: th.tertiary, fillOpacity: 0.55 }, parts.tail));
                if (curve) {
                    txt(bx, by + 22 + baseline(40, 36), chg, 36, { fill: chgFill, tabular: true, ls: -1, base: true });
                    priceText(by + 66 + baseline(20, 14), 14, 0, th.tertiary);
                } else {
                    const pBase = by + 22 + baseline(44, 40);
                    priceText(pBase, 40, -1.2, th.text);
                    txt(bx + textWidth(parts.muted + parts.strong + parts.tail, 40, 400, true, -1.2) + 12, pBase, chg, 14, { w: 500, fill: chgFill, tabular: true, base: true });
                }
            });
        });

        // Wallet summary pill, right-aligned in the readouts
        if (wal && rows.end) {
            const bx = x0 + rows.end.x, by = readY + rows.end.y, ty = by + 7 + baseline(16, 12, true);
            add('rect', { x: bx + 0.5, y: by + 0.5, width: rows.end.w - 1, height: 29, rx: 8, fill: th.surface2, stroke: th.border });
            icon(bx + 13, by + 8, 14, th.text, 'M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1', 'M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4');
            const ax = bx + 13 + 14 + 8, rx_ = ax + mono(wal.addr) + 8, dx = rx_ + mono(wal.real) + 8, ux = dx + mono('·') + 8;
            txt(ax, ty, wal.addr, 12, { mono: true, base: true });
            txt(rx_, ty, wal.real, 12, { mono: true, base: true, fill: m.wallet && m.wallet.realized >= 0 ? th.pos : th.neg });
            txt(dx, ty, '·', 12, { mono: true, base: true, fill: th.tertiary });
            txt(ux, ty, wal.unreal, 12, { mono: true, base: true, fill: m.wallet && m.wallet.unrealized >= 0 ? th.pos : th.neg });
        }
    });

    const linePlot = () => {
        const { x: px, y: py, w: pw, h: ph } = plot;
        const lh = ph / k;
        // drawn in plot px (what the canvas uses), scaled and moved into place as one group
        const vis = lines.map(l => thinLine(l, from, to, maxPoints(variant, pw / k)));   // thinned as the canvas does, so the y range is the same
        const g = geometry(vis, from, to, pw / k, lh, lineRefs(m, lines), focus);
        const heat = variant === 'heat' ? heatSplit(m, lines, g, focus) : undefined;   // green above the reference, red below, as on the canvas
        const paths = seriesPaths(vis, g, variant, heat?.thr);
        const fills = lines.map((l, i) => isSeriesVariant(variant) ? seriesFill(variant, i === sel, l.color) : undefined);
        const o = overlays({ ...m, anchor: m.anchor && inView(m.anchor.t) ? m.anchor : undefined, trades: m.trades.filter(t => inView(t.t)) }, lines, g);
        const textW = (s: string) => textWidth(s, 12, 500), ap = o.anchor && anchorPill(o.anchor, textW);
        const notes = eventPills(m, lines[0], g, ap, inView, textW);
        const level = anchorLevel(m, lines);
        const ly = level && g.y(level.v);
        const yTicks = sel === null || (m.kind === 'pct' && lines.length < 2) ? g.yTicks : priceTicks(g, lines[focus].base, lh);
        // A date about every 70px of the window, as on the canvas
        const xTicks = timeTicks(from, to, Math.max(2, Math.floor((g.r - g.l) / 70))).map(t => ({ left: g.x(t.t), label: t.label })).filter(t => t.left > g.l + 20 && t.left < g.r - 20);
        const main = lines[focus].color;
        const start = E.length;

        // Gradients
        const areaId = `${uid}-area`, stemId = `${uid}-stem`, heatFillId = `${uid}-heat`, heatLineId = `${uid}-heatline`, clipId = `${uid}-clip`;
        add('defs', {},
            h('clipPath', { id: clipId }, h('rect', { x: g.l, y: 0, width: g.r - g.l, height: lh })),
            h('linearGradient', { id: areaId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                h('stop', { offset: 0, stopColor: main, stopOpacity: variant === 'report' ? 0.16 : 0.26 }),
                h('stop', { offset: 1, stopColor: main, stopOpacity: variant === 'report' ? 0 : 0.02 }),
            ),
            h('linearGradient', { id: stemId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                h('stop', { offset: 0, stopColor: main, stopOpacity: 0.7 }),
                h('stop', { offset: 1, stopColor: main, stopOpacity: 0.04 }),
            ),
            ...fills.flatMap((f, i) => (f ? [fillDef(f, `${uid}-fill${i}`, g.top, g.bottom)] : [])),
            ...(heat ? [
                // hard stops at the split: two stops share the offset
                h('linearGradient', { id: heatFillId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                    h('stop', { offset: 0, stopColor: th.pos, stopOpacity: HEAT_FILL.posTop }), h('stop', { offset: heat.off, stopColor: th.pos, stopOpacity: HEAT_FILL.posSplit }),
                    h('stop', { offset: heat.off, stopColor: th.neg, stopOpacity: HEAT_FILL.negSplit }), h('stop', { offset: 1, stopColor: th.neg, stopOpacity: HEAT_FILL.negBottom })),
                h('linearGradient', { id: heatLineId, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.top, x2: 0, y2: g.bottom },
                    h('stop', { offset: 0, stopColor: th.pos }), h('stop', { offset: heat.off, stopColor: th.pos }),
                    h('stop', { offset: heat.off, stopColor: th.hl }), h('stop', { offset: 1, stopColor: th.neg })),
            ] : []),
        );

        // Gridlines per variant
        if (variant === 'report') {
            add('line', { x1: g.l, x2: g.r, y1: g.top, y2: g.top, stroke: th.border });
            add('line', { x1: g.l, x2: g.r, y1: g.bottom, y2: g.bottom, stroke: th.border });
            xTicks.forEach(tk => add('line', { x1: tk.left, x2: tk.left, y1: g.top, y2: g.bottom, stroke: th.border, strokeDasharray: '3 3' }));
        }
        if (variant !== 'hairline' && variant !== 'curve') {
            yTicks.forEach(tk => add('line', { x1: g.l, x2: g.r, y1: tk.top, y2: tk.top, stroke: th.border, strokeDasharray: '2 4' }));
        }
        if (variant !== 'curve') add('line', { x1: g.l, x2: g.r, y1: g.zeroY, y2: g.zeroY, stroke: th.tertiary, strokeOpacity: 0.35, strokeDasharray: '2 4' });

        group({ clipPath: `url(#${clipId})` }, () => {
            // Stems (hairline) or area fill (heat / report / the per-series variants)
            if (sel === null && !isSeriesVariant(variant)) {
                // none selected: no fill under any one line
            } else if (variant === 'hairline') {
                g.stems.forEach(s => add('line', { x1: s.x, x2: s.x, y1: s.y, y2: g.bottom, stroke: `url(#${stemId})`, strokeWidth: 1.5 }));
            } else if (isSeriesVariant(variant)) {
                drawOrder.forEach(i => { if (fills[i]) add('path', { d: paths[i].area, fill: `url(#${uid}-fill${i})` }); });
            } else if (heat) {
                add('path', { d: paths[focus].area, fill: `url(#${heatFillId})` });
            } else {
                add('path', { d: g.areaPath, fill: `url(#${areaId})` });
            }

            // Reference lines: anchor, level, annotation pins, avg buy
            if (o.anchor) add('line', { x1: o.anchor.x, x2: o.anchor.x, y1: g.top, y2: g.bottom, stroke: th.hl, strokeWidth: 1.5, strokeDasharray: '4 4' });
            if (ly !== undefined) add('line', { x1: g.l, x2: g.r, y1: ly, y2: ly, stroke: th.hl, strokeDasharray: '4 4' });
            notes.forEach(n => add('line', { x1: n.ex, x2: n.ex, y1: n.y + 24, y2: n.ey, stroke: th.tertiary, strokeOpacity: 0.6, strokeDasharray: '1 3' }));
            if (o.avg) add('line', { x1: g.l, x2: g.r, y1: o.avg.y, y2: o.avg.y, stroke: th.pos, strokeOpacity: 0.8, strokeDasharray: '6 4' });

            // Series paths (back to front so the focused series sits on top)
            drawOrder.forEach(i => {
                const on = i === sel, lit = on || sel === null;
                const s = isSeriesVariant(variant)
                    ? { ...seriesStroke(variant, on, lines[i].color), opacity: 1 }
                    : { color: lines[i].color, ...plainStroke(lit, lines[i].line), opacity: plainStroke(lit, lines[i].line).alpha };
                add('path', {
                    d: paths[i].d, fill: 'none', stroke: heat && lit ? `url(#${heatLineId})` : s.color, strokeWidth: s.width, strokeOpacity: s.opacity,
                    strokeDasharray: s.dash.join(' ') || undefined, strokeLinecap: 'round', strokeLinejoin: 'round',
                });
            });

            notes.forEach(n => add('circle', { cx: n.ex, cy: n.ey, r: 4, fill: lines[0].color, stroke: th.bg, strokeWidth: 1.5 }));

            // The high and low of the focused line
            if (sel !== null) swingDots(lineSwings(vis[focus], g, from, to, swingMarks(spec.theme)), g, main);

            // Wallet trade triangles
            o.trades.forEach(tr => add('path', { d: tr.d, fill: tr.kind === 'buy' ? th.pos : th.neg, stroke: th.bg, strokeWidth: 1.5, strokeLinejoin: 'round' }));
        });

        // Y/X ticks, the level's and the avg buy's tags
        if (o.avg && o.avg.y >= g.top && o.avg.y <= g.bottom) {
            const aw = o.avg.label.length * 6.6 + 14;
            add('rect', { x: g.l + 0.5, y: o.avg.y - 9.5, width: aw - 1, height: 19, rx: 6, fill: th.bg, stroke: th.pos });
            txt(g.l + 7, o.avg.y, o.avg.label, 11, { fill: th.pos, mono: true });
        }
        if (level && ly !== undefined && ly >= g.top && ly <= g.bottom) txt(g.r - 4, ly - 9, level.label, 11, { fill: th.tertiary, a: 'end', mono: true });
        yTicks.forEach(tk => txt(0, tk.top, tk.label, 12, { fill: th.tertiary, mono: true }));
        xTicks.forEach(tk => txt(tk.left, lh - 8, tk.label, 12, { fill: th.tertiary, a: 'middle', mono: true }));

        // Annotation pills, the anchor pill and the since badge
        notes.forEach(n => {
            add('rect', { x: n.left + 0.5, y: n.y + 0.5, width: n.w - 1, height: 23, rx: 12, fill: th.surface3, stroke: th.border });
            add('circle', { cx: n.left + 13, cy: n.y + 12, r: 3, fill: th.fill });
            txt(n.left + 22, n.y + 12, n.e.label, 12, { w: 500 });
        });
        if (o.anchor && ap) {
            add('rect', { x: ap.left, y: 4, width: ap.w, height: 24, rx: 12, fill: th.hl });
            txt(ap.left + 10, 16, o.anchor.label, 12, { w: 500, fill: th.onHl });
            const sn = o.anchor.since;
            if (sn && inView(lines[0].t[lines[0].t.length - 1]) && sn.y >= g.top && sn.y <= g.bottom) {
                const sw = textW(sn.text) + 20;
                add('rect', { x: sn.x - 10 - sw, y: sn.y - 31, width: sw, height: 24, rx: 12, fill: sn.up ? th.pos : th.neg });
                txt(sn.x - 10 - sw + 10, sn.y - 19, sn.text, 12, { w: 500, fill: th.bg });
            }
        }
        const kids = E.splice(start);
        add('g', { transform: `translate(${px} ${py}) scale(${k})` }, ...kids);
    };

    /** Each mark: a ringed dot and its label in a pill, inside the plot box. */
    const swingDots = (pts: { x: number; y: number; high: boolean; label: string }[], box: { l: number; r: number; top: number; bottom: number }, color: string) => pts.forEach(p => {
        const pl = swingPill(p, p.label.length * 6.6 + 16, box);
        add('circle', { cx: p.x, cy: p.y, r: 3.5, fill: th.bg, stroke: color, strokeWidth: 2 });
        add('rect', { x: pl.left + 0.5, y: pl.top + 0.5, width: pl.w - 1, height: 19, rx: 6, fill: th.bg, stroke: color });
        txt(pl.left + pl.w / 2, pl.top + 10, p.label, 11, { w: 500, fill: color, a: 'middle', mono: true });
    });

    const candlePlot = () => {
        const { x: px, y: py, w: pw, h: ph } = plot;
        const g = candleGeometry(lines[0], from, to, pw / k, ph / k, m.dt);
        const label = (x: number, y: number, s: string, anchor?: string) => txt(x, y, s, 12, { fill: th.tertiary, a: anchor, mono: true });
        const clipId = `${uid}-cclip`, start = E.length;
        // drawn in plot px (what the canvas uses), scaled and moved into place as one group
        add('defs', {}, h('clipPath', { id: clipId }, h('rect', { x: g.l, y: g.top, width: g.r - g.l, height: g.bottom - g.top })));
        g.yTicks.forEach(tk => { add('line', { x1: g.l, x2: g.r, y1: tk.top, y2: tk.top, stroke: th.border, strokeDasharray: '2 4' }); label(0, tk.top, tk.label); });
        g.xTicks.forEach(tk => label(tk.left, ph / k - 8, tk.label, 'middle'));
        group({ clipPath: `url(#${clipId})` }, () => {
            g.bars.forEach(b => {
                const color = b.up ? th.pos : th.neg;
                add('line', { x1: b.x, x2: b.x, y1: b.wick[0], y2: b.wick[1], stroke: color });
                add('rect', { x: b.x - g.bw / 2, y: b.body[0], width: g.bw, height: b.body[1] - b.body[0], fill: color });
            });
            swingDots(candleSwings(g.bars, swingMarks(spec.theme)), g, th.text);
        });
        add('g', { transform: `translate(${px} ${py}) scale(${k})` }, ...E.splice(start));
    };
    switch (m.kind) {
        case 'candles': candlePlot(); break;
        case 'area': case 'pct': linePlot(); break;
        default: assertNever(m.kind);
    }

    // ---------- footer: "Data powered by" with CoinGecko's own mark, and the plotline wordmark ----------
    group({ transform: `scale(${k})` }, () => {
        const footY = H / k - (CARD.border + CARD.padBottom + CARD.footH), credit = 'Data powered by';
        txt(x0, footY + baseline(16, 12), credit, 12, { fill: th.tertiary, base: true });
        add('image', { href: COINGECKO_LOGO[logoVariant(spec.theme.mode)], x: x0 + textWidth(credit, 12) + 6, y: footY, width: 16 * COINGECKO_LOGO_RATIO, height: 16 });
        if (wordmark) {
            const markW = textWidth('plotline', 13, 500, false, -0.4), end = W / k - x0;
            txt(end - markW, footY + baseline(16, 13), 'plotline', 13, { w: 500, ls: -0.4, base: true });
            icon(end - markW - 6 - 15, footY + 0.5, 15, lines[focus].color, 'M3 3v16a2 2 0 0 0 2 2h16', 'M7 16c.5-2 1.5-7 4-7 2 0 2 3 4 3 2.5 0 4.5-5 5-7');
        }
    });

    return h('svg', {
        viewBox: `0 0 ${W} ${H}`,
        xmlns: 'http://www.w3.org/2000/svg',
        ...(size.static ? { width: W, height: H } : {}),
        style: { fontFamily: SANS },
    }, ...E);
}
