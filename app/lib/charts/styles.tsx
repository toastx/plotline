// Style registry: every `Variant` -> its renderer, all pure SVG through the shared `scene` kit in directions.tsx.
// Design ids in "Chart Directions.dc.html": hairline 2a, heat 2b, report 2c | paper 3a, candle 3b, hatch 3c, margin 3d, lime 3e,
// cobalt 3f, yellow 3g, mint 3h, bubble 3i, strip 3j | rule 1a, block 1b, split 1c.
import React from 'react';
import type { ChartSpec, Variant } from '@plotline/types';
import { ANCHOR_LABEL, RES_LABEL, fmtDay, fmtPct, fmtPrice, mix, nearest, onColor, priceParts } from './model';
import { done, f1, hairline, heat, legend, poly, report, scene, tri, type Direction, type FontRole, type Geo, type Look, type Scene, type Size } from './directions';
import { barsOf, drawdown, fit, last, movAvg, place, tw, wrap, type Bar } from './layout';

const h = React.createElement;

// ---------- shared kit ----------
/** Font stacks: the next/font CSS variable in the browser, the bundled TTF family name for resvg. */
const FACES = {
    newsreader: ['Newsreader', 'serif'], plex: ['IBM Plex Sans', 'sans-serif'], archivo: ['Archivo', 'sans-serif'], bricolage: ['Bricolage Grotesque', 'sans-serif'],
    schibsted: ['Schibsted Grotesk', 'sans-serif'], bangers: ['Bangers', 'cursive'], comic: ['Comic Neue', 'sans-serif'],
} as const;
const face = (f: keyof typeof FACES, size: Size) => `${size.static ? '' : `var(--font-${f}), `}'${FACES[f][0]}', ${FACES[f][1]}`;

export type Tone = { bg: string; ink: string; muted: string; grid: string; line: string; soft: string };
/** A tone (page, ink, line colour, tint) as the scene's palette override, so shared overlays pick it up. */
const lookOf = (t: Tone, dark: boolean, o: Look = {}): Look => ({
    dark, accent: t.line, ...o,
    th: { bg: t.bg, text: t.ink, muted: t.muted, dim: t.muted, grid: t.grid, border: t.grid, surface: t.soft, surface2: t.bg, ...o.th },
});

const stroke = (S: Scene, d: string, color: string, w: number, o: Record<string, unknown> = {}) =>
    S.add('path', { d, fill: 'none', stroke: color, strokeWidth: w, strokeLinejoin: 'round', strokeLinecap: 'round', ...o });

/** Polygon between a polyline and the horizontal level `y`. */
const fillTo = (S: Scene, p: number[][], y: number, fill: string, o: Record<string, unknown> = {}) =>
    S.add('path', { d: `${poly(p)}L${f1(last(p)[0])},${f1(y)}L${f1(p[0][0])},${f1(y)}Z`, fill, ...o });

/** Last value of every line: a dot and the price, or the % change when comparing. */
const endLabels = (S: Scene, g: Geo, o: { dx: number; fs: number; font?: FontRole; r?: number }) =>
    S.m.lines.forEach((l, i) => {
        const y = g.ys(last(l.y)), x = g.xs(last(l.t));
        S.add('circle', { cx: x, cy: y, r: o.r ?? 3.5 * S.k, fill: S.cols[i] });
        S.rich(x + o.dx, y, [{ p: S.m.pct ? fmtPct(last(l.y)) : priceParts(last(l.c)), fill: S.cols[i] }], o.fs, { w: 600, font: o.font });
    });

// ---------- paper: serif headline, one navy line on warm paper, the period after the anchor shaded ----------
export const PAPER: [Tone, Tone] = [
    { bg: '#FAF7F2', ink: '#1A1A1A', muted: '#5E5A54', grid: '#E2DDD4', line: '#1F3A68', soft: '#EEE8DD' },
    { bg: '#16140F', ink: '#EFE9DC', muted: '#A59F92', grid: '#2C2922', line: '#8FB0F0', soft: '#211E17' },
];
export const paper: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', t = PAPER[+dark], plex = face('plex', size);
    const S = scene(spec, data, size, lookOf(t, dark, { cols: [t.line, t.muted, '#A8742C'], fonts: { sans: plex, num: plex, display: face('newsreader', size) } }));
    const { m, th, A, k, W, H, T, add } = S, P = 28 * k, x1 = W - P - 70 * k, y0 = P + 80 * k, yb = H - P - 40 * k, a = m.anchor;
    S.frame();
    add('rect', { x: P, y: P - 6 * k, width: 40 * k, height: 4 * k, fill: A.line });
    T(P, P + 22 * k, spec.title, fit(spec.title, 27 * k, W - 2 * P), { w: 600, font: 'display' });
    T(P, P + 52 * k, S.subtitle, 14 * k, { fill: th.muted });
    if (m.lines.length > 1) legend(S, W - P, P + 52 * k, 12 * k);
    const g = S.geo(P, x1, y0 + 34 * k, yb - 4 * k, 'left', P, W - 2 * P + 6 * k);
    if (a) {
        const ax = g.xs(a.t);
        add('rect', { x: ax, y: y0, width: x1 - ax, height: yb - y0, fill: th.surface });
        T(ax + 8 * k, yb - 12 * k, `AFTER ${ANCHOR_LABEL[a.kind].toUpperCase()}`, 10.5 * k, { w: 600, fill: th.muted, ls: '0.08em' });
    }
    S.yAxis(g, { rule: { x2: W - P, dash: '' }, dy: -8 * k, badge: false, avoid: m.lines.map(l => g.ys(last(l.y)) + 8 * k) });
    add('line', { x1: P, x2: W - P, y1: yb, y2: yb, stroke: th.text, strokeWidth: 1.25 * k });
    S.xAxis(g);
    S.compare(g, 1, false);
    stroke(S, poly(S.pts(g, 0, S.maxPts(g, 1))), A.line, 2.25 * k, { strokeDasharray: S.dashFor(0, k) });
    const lane = y0 + 6 * k;
    for (const p of place(g.xs, W - P, S.marks(true, true), 14 * k, 1, 10 * k)) {
        const y = g.ys(p.e.v);
        add('line', { x1: p.x, x2: p.x, y1: lane + 8 * k, y2: y - 5 * k, stroke: th.text, strokeWidth: 0.75 * k });
        add('circle', { cx: p.x, cy: y, r: 3 * k, fill: p.e.acc ? A.line : th.bg, stroke: p.e.acc ? A.line : th.text, strokeWidth: 1.25 * k });
        if (p.lane >= 0) T(p.x + (p.flip ? -5 : 5) * k, lane, p.label, 14 * k, { font: 'display', a: p.flip ? 'end' : 'start', style: { fontStyle: 'italic' } });
    }
    endLabels(S, g, { dx: 8 * k, fs: 13 * k });
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 4 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- candle: OHLC candles, a moving average, a volume pane and an OHLC readout ----------
const MA_BARS = 7;
export const candle: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size), { m, th, A, k, W, H, T, add } = S, P = 22 * k, up = th.pos, dn = th.neg;
    const ma = spec.theme.mode === 'dark' ? '#60A5FA' : '#2563EB', x0 = P + 4 * k, x1 = W - P - 78 * k;
    const bars = barsOf(data.series[0].candles, Math.ceil(data.series[0].candles.length / Math.floor((x1 - x0) / (6 * k))));
    const hasVol = bars.some(b => b.v > 0), y0 = P + 84 * k, y1 = hasVol ? H - P - 112 * k : H - P - 40 * k, vy1 = H - P - 40 * k;
    const g = S.geo(x0, x1, y0, y1, 'right', x1 + 4 * k, W - P - x1 - 4 * k);
    S.frame();
    T(P, P + 14 * k, spec.title, 15 * k, { w: 600 });
    T(W - P, P + 14 * k, S.subtitle, 13 * k, { fill: th.muted, a: 'end' });

    const Y = (v: number) => g.ys(m.val(0, v));
    const rd = bars[hover == null ? bars.length - 1 : nearest(bars.map(b => b.t), hover)], r2 = P + 36 * k;
    let hx = P;
    for (const [l, v] of [['O', rd.o], ['H', rd.h], ['L', rd.l], ['C', rd.c]] as const) {
        const s = fmtPrice(v);
        T(hx, r2, l, 11.5 * k, { fill: th.muted, font: 'num' });
        T(hx + 13 * k, r2, s, 11.5 * k, { fill: rd.c >= rd.o ? up : dn, w: 500, font: 'num' });
        hx += 13 * k + tw(s, 11.5 * k, 0.6) + 14 * k;
    }
    add('line', { x1: W - P - 74 * k, x2: W - P - 56 * k, y1: r2, y2: r2, stroke: ma, strokeWidth: 2 * k });
    T(W - P - 50 * k, r2, `MA ${MA_BARS}`, 11.5 * k, { fill: th.muted, font: 'num' });

    S.yAxis(g, { rule: {}, avoid: [Y(last(bars).c)] });
    add('line', { x1: P, x2: W - P, y1: y1 + 9 * k, y2: y1 + 9 * k, stroke: th.border });
    const bw = (x1 - x0) / bars.length * 0.62, vmax = Math.max(...bars.map(b => b.v), 1e-12);
    for (const isUp of [true, false]) {
        const bs = bars.filter(b => (b.c >= b.o) === isUp), col = isUp ? up : dn, x = (b: Bar) => g.xs(b.t);
        const clampY = (y: number) => Math.max(g.y0 - 6 * k, Math.min(g.y1, y));
        add('path', { d: bs.map(b => `M${f1(x(b))},${f1(clampY(Y(b.h)))}V${f1(clampY(Y(b.l)))}`).join(''), fill: 'none', stroke: col, strokeWidth: 1.25 * k });
        add('path', { d: bs.map(b => `M${f1(x(b) - bw / 2)},${f1(Y(Math.max(b.o, b.c)))}h${f1(bw)}v${f1(Math.max(1.5 * k, Math.abs(Y(b.o) - Y(b.c))))}h${f1(-bw)}Z`).join(''), fill: col });
        if (hasVol) add('path', { d: bs.map(b => { const hh = b.v / vmax * (vy1 - y1 - 18 * k); return `M${f1(x(b) - bw / 2)},${f1(vy1 - hh)}h${f1(bw)}v${f1(hh)}h${f1(-bw)}Z`; }).join(''), fill: col, fillOpacity: 0.45 });
    }
    S.compare(g, 1, false);
    const avg = bars.map((b, i) => g.ys(m.val(0, bars.slice(Math.max(0, i - MA_BARS + 1), i + 1).reduce((s, x) => s + x.c, 0) / Math.min(i + 1, MA_BARS))));
    stroke(S, poly(bars.map((b, i) => [g.xs(b.t), avg[i]])), ma, 1.5 * k);
    S.anchorLine(g);
    S.trades(g);
    const yl = Y(last(bars).c), tag = m.pct ? fmtPct(last(m.lines[0].y)) : fmtPrice(last(bars).c);
    add('rect', { x: x1 + 4 * k, y: yl - 10 * k, width: W - P - x1 - 4 * k, height: 20 * k, rx: 4 * k, fill: last(bars).c >= last(bars).o ? up : dn });
    T(x1 + 9 * k, yl, tag, 10.5 * k, { w: 500, font: 'num', fill: '#FFFFFF' });
    S.pills(g, P + 48 * k, true);
    S.xAxis({ ...g, y1: vy1 }, { font: 'num' });
    S.tooltip(g, hover, { cross: true, rx: 6 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- hatch: black and grey only; meaning from dashes, hatching and numbered footnotes ----------
export const HATCH: [Tone, Tone] = [
    { bg: '#FFFFFF', ink: '#000000', muted: '#444444', grid: '#D4D4D4', line: '#000000', soft: '#F2F2F2' },
    { bg: '#000000', ink: '#FFFFFF', muted: '#BBBBBB', grid: '#3A3A3A', line: '#FFFFFF', soft: '#161616' },
];
export const hatch: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', t = HATCH[+dark], plex = face('plex', size), pid = `${size.id ?? 'c'}-hp`;
    const S = scene(spec, data, size, lookOf(t, dark, {
        cols: [t.ink, mix(t.ink, t.bg, 0.35), mix(t.ink, t.bg, 0.55)], fonts: { sans: plex, num: plex, display: face('newsreader', size) }, th: { pos: t.ink, neg: t.muted },
    }));
    const { m, th, k, W, H, T, add } = S, P = 28 * k, x0 = P + 56 * k, x1 = W - P - 6 * k, y0 = P + 66 * k, y1 = H - P - 84 * k, a = m.anchor;
    S.frame();
    T(P, P + 8 * k, 'Figure 1', 15 * k, { w: 700, font: 'display' });
    T(P + tw('Figure 1', 15 * k, 0.5) + 10 * k, P + 8 * k, spec.title, fit(spec.title, 15 * k, W - 2 * P - 90 * k), { font: 'display' });
    add('line', { x1: P, x2: W - P, y1: P + 24 * k, y2: P + 24 * k, stroke: th.text, strokeWidth: 0.75 * k });

    let lx = P;
    const ly = P + 44 * k, key = (label: string, sample: () => void) => { sample(); T(lx + 28 * k, ly, label, 12 * k); lx += 28 * k + tw(label, 12 * k, 0.55) + 20 * k; };
    m.lines.forEach((l, i) => key(l.label, () => add('line', { x1: lx, x2: lx + 22 * k, y1: ly, y2: ly, stroke: S.cols[i], strokeWidth: (i ? 1.5 : 1.75) * k, strokeDasharray: S.dashFor(i, k * 1.6) })));
    if (m.lines.length === 1) key('Moving average', () => add('line', { x1: lx, x2: lx + 22 * k, y1: ly, y2: ly, stroke: S.cols[1], strokeWidth: 1.5 * k, strokeDasharray: `${5 * k} ${3 * k}` }));
    if (a) key(`After ${ANCHOR_LABEL[a.kind].toLowerCase()}`, () => add('rect', { x: lx, y: ly - 6 * k, width: 16 * k, height: 12 * k, fill: `url(#${pid})`, stroke: th.muted, strokeWidth: 0.75 * k }));

    const g = S.geo(x0, x1, y0 + 30 * k, y1 - 4 * k, 'left', P, x0 - P - 2 * k);
    add('pattern', { id: pid, width: 6 * k, height: 6 * k, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        h('rect', { width: 6 * k, height: 6 * k, fill: t.bg }), h('line', { x1: 0, y1: 0, x2: 0, y2: 6 * k, stroke: dark ? '#555555' : '#A8A8A8', strokeWidth: 1.2 * k }));
    if (a) add('rect', { x: g.xs(a.t), y: y0, width: x1 - g.xs(a.t), height: y1 - y0, fill: `url(#${pid})` });
    S.yAxis(g, { rule: { dash: '' }, badge: false });
    add('line', { x1: x0, x2: x1, y1, y2: y1, stroke: th.text });
    S.xAxis(g);
    S.compare(g, 1, false);
    const main = S.pts(g, 0, S.maxPts(g, 1)), d = poly(main);
    if (m.lines.length === 1) {
        const w = Math.max(1, Math.round(main.length * 0.04));
        stroke(S, poly(movAvg(main.map(p => p[1]), w).map((y, i) => [main[i][0], y])), S.cols[1], 1.5 * k, { strokeDasharray: `${5 * k} ${3 * k}` });
    }
    stroke(S, d, th.bg, 5 * k);
    stroke(S, d, th.text, 1.75 * k, { strokeDasharray: S.dashFor(0, k) });

    let prev: { x: number; cy: number } | undefined, nx = P;
    const ny = y1 + 40 * k;
    S.marks(true, true).forEach((e, j) => {
        const x = g.xs(e.t), y = g.ys(e.v);
        let cy = Math.max(y - 24 * k, y0 + 9 * k);
        if (prev && Math.abs(prev.x - x) < 20 * k && Math.abs(prev.cy - cy) < 20 * k) cy = prev.cy - 20 * k;
        prev = { x, cy };
        add('line', { x1: x, x2: x, y1: cy + 9 * k, y2: y - 3 * k, stroke: th.text, strokeWidth: 0.9 * k });
        add('circle', { cx: x, cy: y, r: 2.5 * k, fill: th.text });
        add('circle', { cx: x, cy, r: 9 * k, fill: th.bg, stroke: th.text, strokeWidth: 1.25 * k });
        T(x, cy, String(j + 1), 12 * k, { w: 700, font: 'display', a: 'middle' });
        const note = e.acc ? `${e.label}.` : `${e.label}, ${fmtDay(e.t)}.`, w = 22 * k + tw(note, 13 * k, 0.47);
        if (nx + w > W - P) return;
        add('circle', { cx: nx + 8 * k, cy: ny, r: 8 * k, fill: th.bg, stroke: th.text });
        T(nx + 8 * k, ny, String(j + 1), 11 * k, { w: 700, font: 'display', a: 'middle' });
        T(nx + 22 * k, ny, note, 13 * k, { font: 'display' });
        nx += w + 18 * k;
    });
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 0 });
    S.foot(P);
    return done(S, g);
};

// ---------- margin: drawdown and recovery shaded in two tones against their reference levels, explained in a margin column ----------
export const MARGIN: [Tone & { a: string; b: string }, Tone & { a: string; b: string }] = [
    { bg: '#F5EFE3', ink: '#2A241E', muted: '#6B6257', grid: '#E3DACB', line: '#2A241E', soft: '#ECE3D2', a: '#A8581A', b: '#2C6B66' },
    { bg: '#1B1712', ink: '#F1E9DA', muted: '#A89E8E', grid: '#2E2820', line: '#F1E9DA', soft: '#25201A', a: '#E39A55', b: '#62B7AE' },
];
export const margin: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', t = MARGIN[+dark], plex = face('plex', size);
    const S = scene(spec, data, size, lookOf(t, dark, { cols: [t.ink, t.muted, t.b], fonts: { sans: plex, num: plex, display: face('newsreader', size) } }));
    const { m, th, k, W, H, T, add } = S, P = 28 * k, mw = 196 * k, x1 = W - P - mw, y0 = P + 58 * k, y1 = H - P - 34 * k, L = m.lines[0];
    S.frame();
    T(P, P + 8 * k, spec.title, fit(spec.title, 20 * k, W - 2 * P), { w: 700, font: 'display' });
    T(P, P + 34 * k, S.subtitle, 12.5 * k, { fill: th.muted });
    const g = S.geo(P, x1, y0 + 68 * k, y1 - 6 * k, 'right', P - 6 * k, 0), dd = drawdown(L.c);
    S.yAxis(g, { rule: { dash: '' }, dy: -8 * k, badge: false });
    add('line', { x1: P, x2: x1, y1, y2: y1, stroke: th.text });
    S.xAxis(g);
    S.compare(g, 1, false);
    const cut = (a: number, b: number) => S.pts({ ...g, ta: L.t[a], tb: L.t[b] }, 0, S.maxPts(g, 1));
    if (dd) {
        const { peak: pk, trough: tr } = dd, yp = g.ys(L.y[pk]), yt = g.ys(L.y[tr]), xp = g.xs(L.t[pk]), xt = g.xs(L.t[tr]);
        fillTo(S, cut(pk, tr), yp, t.a, { fillOpacity: 0.16 });
        fillTo(S, cut(tr, L.t.length - 1), yt, t.b, { fillOpacity: 0.14 });
        add('line', { x1: xp, x2: xt + 30 * k, y1: yp, y2: yp, stroke: t.a, strokeWidth: 1.25 * k, strokeDasharray: `${2 * k} ${3 * k}` });
        add('line', { x1: xt - 10 * k, x2: x1, y1: yt, y2: yt, stroke: t.b, strokeWidth: 1.25 * k, strokeDasharray: `${2 * k} ${3 * k}` });
        const ri = Math.round(tr + (L.t.length - 1 - tr) * 0.62), lx = Math.max(P + 50 * k, (xp + xt) / 2), yr = g.ys(L.y[ri]);
        const rx = Math.min(g.xs(L.t[ri]), x1 - 45 * k), ry = yt - yr > 44 * k ? (yt + yr) / 2 : yr - 44 * k; // a thin band puts the label above the line
        T(lx, yp - 34 * k, fmtPct((L.c[tr] / L.c[pk] - 1) * 100), 20 * k, { w: 700, fill: t.a, a: 'middle', font: 'display' });
        T(lx, yp - 15 * k, 'drawdown', 11.5 * k, { fill: t.a, a: 'middle' });
        T(rx, ry - 8 * k, fmtPct((last(L.c) / L.c[tr] - 1) * 100), 20 * k, { w: 700, fill: t.b, a: 'middle', font: 'display' });
        T(rx, ry + 12 * k, 'recovery', 11.5 * k, { fill: t.b, a: 'middle' });
        add('circle', { cx: xp, cy: yp, r: 4 * k, fill: t.a });
        add('circle', { cx: xt, cy: yt, r: 4 * k, fill: th.text });
    }
    stroke(S, poly(S.pts(g, 0, S.maxPts(g, 1))), th.text, 2 * k, { strokeDasharray: S.dashFor(0, k) });
    add('circle', { cx: g.xs(last(L.t)), cy: g.ys(last(L.y)), r: 4 * k, fill: t.b });
    S.pills(g, y0, true);
    S.trades(g);

    const mx = x1 + 24 * k, note = (title: string, color: string, text: string, y: number) => {
        T(mx, y, title, 15 * k, { w: 700, fill: color, font: 'display' });
        wrap(text, Math.floor((mw - 30 * k) / (6 * k))).forEach((line, i) => T(mx, y + (22 + i * 18) * k, line, 12 * k));
    };
    add('line', { x1: mx - 12 * k, x2: mx - 12 * k, y1: y0, y2: y1, stroke: th.grid });
    if (dd) {
        note('Drawdown', t.a, 'Fall from the high to the low, as a share of the high.', y0 + 8 * k);
        note('Recovery', t.b, 'Rise from the low to the latest price, as a share of the low.', y0 + 110 * k);
    } else note('No drawdown', t.a, 'The price never fell back from a high in this range.', y0 + 8 * k);
    S.tooltip(g, hover, { cross: true, rx: 4 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- lime: the percentage is the picture; the chart is a full-bleed band along the bottom ----------
export const LIME: [Tone, Tone] = [
    { bg: '#D4FF3A', ink: '#0A0A0A', muted: '#33400A', grid: '#B9E02A', line: '#0A0A0A', soft: '#C2EC28' },
    { bg: '#060606', ink: '#FFFFFF', muted: '#A3A39B', grid: '#222222', line: '#D4FF3A', soft: '#18210A' },
];
export const lime: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', t = LIME[+dark], archivo = face('archivo', size);
    const S = scene(spec, data, size, lookOf(t, dark, { cols: dark ? [t.line, '#FFFFFF', '#FF7A59'] : [t.ink, '#FFFFFF', '#4A5A12'], fonts: { sans: archivo, display: archivo } }));
    const { m, th, A, W, H, T, add } = S, u = W / 1200, P = 50 * u, a = m.anchor, x1 = W - 60 * u, ybot = H - 90 * u;
    S.frame();
    const names = m.lines.map(l => l.label).join(' vs ');
    T(P, 72 * u, names, fit(names, 34 * u, W * 0.5), { w: 800 });
    T(W - P, 72 * u, a ? `${S.sinceLabel.toUpperCase()} ${fmtDay(a.t).toUpperCase()}` : S.subtitle.toUpperCase(), 22 * u, { w: 700, fill: th.muted, a: 'end', ls: '0.08em' });
    T(P, H * 0.31, fmtPct(S.sinceStat), 220 * u, { w: 900, font: 'display', fill: A.line, ls: '-0.02em', style: { fontStretch: 'extra-condensed' } });
    S.rich(P + 6 * u, H * 0.47, [{ p: priceParts(S.lastPrice) }], 38 * u, { w: 500, font: 'num' });

    const g = S.geo(0, x1, H * 0.58, ybot, 'right', x1, 0), main = S.pts(g, 0, S.maxPts(g, 1)), py = a && g.ys(a.v), px = a && g.xs(a.t);
    fillTo(S, main, H, th.surface);
    S.compare(g, 1, false, 4 * u);
    stroke(S, poly(main), A.line, 7 * u, { strokeDasharray: S.dashFor(0, u) });
    if (a && px !== undefined && py !== undefined) {
        const label = ANCHOR_LABEL[a.kind].toUpperCase(), w = tw(label, 20 * u, 0.62) + 40 * u;
        add('line', { x1: px, x2: px, y1: py + 14 * u, y2: H, stroke: th.text, strokeOpacity: 0.6, strokeWidth: 2 * u, strokeDasharray: `${6 * u} ${6 * u}` });
        add('rect', { x: px - w / 2, y: py - 74 * u, width: w, height: 40 * u, rx: 20 * u, fill: th.text });
        T(px, py - 54 * u, label, 20 * u, { w: 800, fill: th.bg, a: 'middle', ls: '0.06em' });
        add('circle', { cx: px, cy: py, r: 8 * u, fill: th.text, stroke: th.bg, strokeWidth: 3 * u });
    }
    add('circle', { cx: x1, cy: g.ys(last(m.lines[0].y)), r: 11 * u, fill: A.line, stroke: th.bg, strokeWidth: 4 * u });
    S.pills(g, H * 0.52, false);
    S.trades(g);
    S.tooltip(g, hover, { cross: false, rx: 12 * S.k });
    S.foot(34 * u);
    return done(S, g);
};

// ---------- cobalt: cobalt field, one white line, tilted sticker labels ----------
export const COBALT: [Tone, Tone] = [
    { bg: '#EEF0FF', ink: '#14208F', muted: '#4B58C9', grid: '#C9CEFA', line: '#2B3FE0', soft: '#DCE1FF' },
    { bg: '#2B3FE0', ink: '#FFFFFF', muted: '#D5DAFA', grid: '#6A78EA', line: '#FFFFFF', soft: '#4054E3' },
];
export const YELLOW = '#FFE14D', BLACK = '#111111';
export const cobalt: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', t = COBALT[+dark], bric = face('bricolage', size);
    const S = scene(spec, data, size, lookOf(t, dark, { cols: dark ? ['#FFFFFF', YELLOW, '#FF9AB8'] : [t.line, '#D99A00', '#D6336C'], fonts: { sans: bric, display: bric } }));
    const { m, th, A, W, H, T, add } = S, u = W / 1200, P = 60 * u, x1 = W - 190 * u, g = S.geo(P, x1, 190 * u, H - 104 * u, 'right', x1, 0);
    S.frame();
    T(P, 84 * u, spec.title, fit(spec.title, 50 * u, W - 2 * P - (m.lines.length > 1 ? 220 * u : 0)), { w: 800, font: 'display', ls: '-0.02em' });
    if (m.lines.length > 1) legend(S, W - P, 84 * u, 18 * u);

    const main = S.pts(g, 0, S.maxPts(g, 1));
    fillTo(S, main, g.y1, th.surface);
    add('line', { x1: P, x2: x1, y1: g.y1, y2: g.y1, stroke: th.grid, strokeWidth: 2 * u });
    S.xAxis(g);
    S.compare(g, 1, false, 3.5 * u);
    stroke(S, poly(main), A.line, 6 * u, { strokeDasharray: S.dashFor(0, u) });

    const boxes: number[][] = [], hh = 48 * u;
    for (const e of S.marks(true, true)) {
        const x = g.xs(e.t), y = g.ys(e.v), w = tw(e.label, 24 * u, 0.56) + 34 * u, sx = Math.max(P, Math.min(x + 24 * u - w, x1 - w));
        let sy = y - 96 * u;
        while (boxes.some(([l, r, top]) => sx < r && sx + w > l && Math.abs(sy - top) < hh + 8 * u) && sy > g.y0 - 60 * u) sy -= hh + 8 * u;
        boxes.push([sx, sx + w, sy]);
        const color = e.acc ? '#FFFFFF' : YELLOW;
        add('line', { x1: x, x2: x, y1: y - 10 * u, y2: sy + hh, stroke: BLACK, strokeWidth: 3 * u });
        add('g', { transform: `rotate(-4 ${sx + w / 2} ${sy + hh / 2})` },
            h('rect', { x: sx, y: sy, width: w, height: hh, rx: 12 * u, fill: color, stroke: BLACK, strokeWidth: 3 * u }),
            h('text', { x: sx + w / 2, y: sy + hh / 2, fontSize: 24 * u, fontWeight: 700, fill: BLACK, textAnchor: 'middle', dominantBaseline: 'central' }, e.label));
        add('circle', { cx: x, cy: y, r: 9 * u, fill: color, stroke: BLACK, strokeWidth: 3 * u });
    }
    const ye = g.ys(last(m.lines[0].y));
    add('circle', { cx: x1, cy: ye, r: 12 * u, fill: dark ? YELLOW : t.line, stroke: dark ? BLACK : t.bg, strokeWidth: 3 * u });
    const pct = fmtPct(S.sinceStat);
    T(x1 + 20 * u, ye, pct, fit(pct, 44 * u, W - x1 - 30 * u), { w: 800, font: 'display', fill: dark ? YELLOW : t.line });
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 12 * S.k });
    S.foot(26 * u);
    return done(S, g);
};

// ---------- cards: a chart panel inside a bigger composition (yellow, mint) ----------
type Box = { x: number; y: number; w: number; h: number };
/** The chart inside a card, in the card's own palette: area, line, event pills from `top`, month ticks, wallet markers, hover and footer. */
const cardPlot = (S: Scene, hover: number | null | undefined, c: Box, top: number, o: { area: string; w: number }) => {
    const { A, k, add } = S, pad = Math.min(36 * k, c.w * 0.07), x1 = c.x + c.w - pad;
    const g = S.geo(c.x + pad, x1, c.y + top + 30 * k, c.y + c.h - (S.m.wallet ? 84 : 64) * k, 'right', x1, 0), main = S.pts(g, 0, S.maxPts(g, 1));
    fillTo(S, main, g.y1, o.area);
    S.compare(g, 1, false, o.w * 0.6);
    stroke(S, poly(main), A.line, o.w, { strokeDasharray: S.dashFor(0, k) });
    add('circle', { cx: last(main)[0], cy: last(main)[1], r: 4.5 * k, fill: A.line });
    S.pills(g, c.y + top, true);
    S.xAxis(g, { font: 'num' });
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 8 * k });
    S.foot(c.x + pad, { x1, y: c.y + c.h - 22 * k });
    return g;
};
/** First two lines of `s` wrapped to `n` characters, with an ellipsis when more was cut. */
const twoLines = (s: string, n: number) => { const l = wrap(s, n); return l.length > 2 ? [l[0], `${l[1].slice(0, n - 1)}…`] : l; };

// ---------- yellow: a loud brand field with a headline, a call to action and a product card holding the prompt and its chart ----------
export const yellow: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', o = dark ? '#0A0A0A' : '#FFD60A', c = dark ? '#FFD60A' : '#0A0A0A', hi = dark ? '#0A0A0A' : '#FFFFFF', lo = dark ? '#4A4000' : '#BDBDBD', ink = dark ? '#FFD60A' : '#0A0A0A';
    const S = scene(spec, data, size, lookOf({ bg: c, ink: hi, muted: lo, grid: mix(c, hi, 0.18), line: o, soft: c }, !dark, {
        fonts: { display: face('archivo', size) }, th: { pos: dark ? '#0F7B3F' : '#4ADE80', neg: dark ? '#C62828' : '#F87171' },
    }));
    const { th, W, H, T, add } = S, wide = W / H > 1.3, u = wide ? Math.min(W / 1200, H / 630) : W / 1080, P = (wide ? 60 : 56) * u, a = S.m.anchor;
    add('rect', { x: 0.5, y: 0.5, width: W - 1, height: H - 1, rx: size.card ? 0 : 16, fill: o, stroke: size.card ? 'none' : th.border });
    const card: Box = wide ? { x: W * 0.53, y: H * 0.09, w: W * 0.42, h: H * 0.82 } : { x: P, y: H * 0.46, w: W - 2 * P, h: H * 0.48 }, cu = Math.min(card.w / 504, card.h / 516);
    const hs = wide ? 92 * u : 96 * u, hy = wide ? 170 * u : 0.17 * H, shout = { w: 900, font: 'display', fill: ink, style: { fontStretch: 'extra-condensed' } } as const;
    T(P, wide ? 70 * u : 0.07 * H, 'plotline', 28 * u, { w: 700, fill: ink });
    T(P, hy, 'TYPE A PROMPT.', hs, shout);
    T(P, hy + hs * 1.02, 'GET THE CHART.', hs, shout);
    if (wide) { T(P, 330 * u, 'Annotated crypto charts for blogs and X,', 24 * u, { fill: ink }); T(P, 362 * u, 'with a Solana Blink built in.', 24 * u, { fill: ink }); }
    const cy = wide ? 412 * u : 0.36 * H, cw = (wide ? 320 : 330) * u, ch = (wide ? 72 : 64) * u;
    add('rect', { x: P, y: cy, width: cw, height: ch, rx: ch / 2, fill: ink });
    T(P + cw / 2, cy + ch / 2, 'Try plotline free  →', 26 * u, { w: 600, fill: o, a: 'middle' });
    T(P, H - (wide ? 44 : 0.03 * H), 'Illustrative chart. Not financial advice.', 15 * u, { fill: ink });

    add('rect', { x: card.x, y: card.y, width: card.w, height: card.h, rx: 28 * cu, fill: c });
    const x = card.x + 36 * cu, prompt = twoLines(spec.prompt ?? spec.title, Math.floor((card.w - 72 * cu) / (19 * cu * 0.6)));
    prompt.forEach((l, i) => T(x, card.y + (48 + i * 28) * cu, `${i ? '  ' : '> '}${l}`, 19 * cu, { fill: o, font: 'num' }));
    T(x, card.y + 150 * cu, fmtPct(S.sinceStat), 72 * cu, { w: 900, font: 'display', fill: hi, style: { fontStretch: 'extra-condensed' } });
    T(x, card.y + 196 * cu, `${S.sinceLabel.toLowerCase()}${a ? `, ${fmtDay(a.t)}` : ''}`, 18 * cu, { fill: lo });
    return done(S, cardPlot(S, hover, card, 222 * cu, { area: mix(o, c, 0.82), w: 5 * cu }));
};

// ---------- mint: the typed prompt, an arrow, then the result ----------
export const mint: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', bg = dark ? '#0B3D2E' : '#F3EFE4', ink = dark ? '#F3EFE4' : '#0B3D2E', line = dark ? '#7CF2B0' : '#0E8F5F', cardBg = dark ? '#12523F' : '#E3EADF';
    const bric = face('bricolage', size), S = scene(spec, data, size, lookOf(
        { bg: cardBg, ink, muted: dark ? '#BFD9CD' : '#4D6B5E', grid: mix(cardBg, ink, 0.15), line, soft: mix(cardBg, line, 0.14) }, dark, { fonts: { sans: bric, display: bric } },
    ));
    const { th, A, W, H, T, add } = S, wide = W / H > 1.3, u = wide ? Math.min(W / 1200, H / 630) : W / 1080, P = (wide ? 50 : 80) * u, a = S.m.anchor;
    add('rect', { x: 0.5, y: 0.5, width: W - 1, height: H - 1, rx: size.card ? 0 : 16, fill: bg, stroke: size.card ? 'none' : th.border });
    const card: Box = wide ? { x: W * 0.52, y: P, w: W - P - W * 0.52, h: H - 2 * P } : { x: P, y: 548 * u, w: W - 2 * P, h: 380 * u };
    const hs = (wide ? 54 : 84) * u, prompt: Box = wide ? { x: P, y: 230 * u, w: W * 0.44 - P, h: 150 * u } : { x: P, y: 290 * u, w: W - 2 * P, h: 160 * u };
    T(P, P + hs * 0.55, 'From a sentence', hs, { w: 800, fill: ink, ls: '-0.02em' });
    T(P, P + hs * 1.6, 'to a chart.', hs, { w: 800, fill: line, ls: '-0.02em' });

    const pad = 44 * u, lines = twoLines(spec.prompt ?? spec.title, Math.floor((prompt.w - 2 * pad) / ((wide ? 24 : 32) * u * 0.6)));
    add('rect', { x: prompt.x, y: prompt.y, width: prompt.w, height: prompt.h, rx: 28 * u, fill: ink });
    add('path', { d: `M${prompt.x + 60 * u},${prompt.y + prompt.h - 4 * u}L${prompt.x + 40 * u},${prompt.y + prompt.h + 40 * u}L${prompt.x + 110 * u},${prompt.y + prompt.h - 4 * u}Z`, fill: ink });
    lines.forEach((l, i) => T(prompt.x + pad, prompt.y + prompt.h / 2 + (i - (lines.length - 1) / 2) * (wide ? 34 : 50) * u, l, (wide ? 24 : 32) * u, { fill: bg, font: 'num' }));
    const ax = wide ? prompt.x + prompt.w + 14 * u : W / 2, ay = wide ? prompt.y + prompt.h / 2 : prompt.y + prompt.h + 22 * u, d = 14 * u, len = wide ? card.x - ax - 14 * u : 54 * u;
    add('path', { d: wide ? `M${ax},${ay}h${len}m${-d},${-d}l${d},${d}l${-d},${d}` : `M${ax},${ay}v${len}m${-d},${-d}l${d},${d}l${d},${-d}`, fill: 'none', stroke: line, strokeWidth: 4 * u, strokeLinecap: 'round', strokeLinejoin: 'round' });

    add('rect', { x: card.x, y: card.y, width: card.w, height: card.h, rx: 28 * u, fill: cardBg });
    const pct = fmtPct(S.sinceStat), x = card.x + 44 * u;
    T(x, card.y + 56 * u, pct, 64 * u, { w: 800, fill: A.line });
    T(x + tw(pct, 64 * u, 0.62) + 18 * u, card.y + 64 * u, `${S.sinceLabel.toLowerCase()}${a ? `, ${fmtDay(a.t)}` : ''}`, 24 * u, { fill: th.muted });
    const g = cardPlot(S, hover, card, 104 * u, { area: th.surface, w: 6 * u });
    const cta = { w: (wide ? 250 : 330) * u, h: (wide ? 60 : 80) * u }, cy = wide ? H - P - cta.h : 960 * u;
    add('rect', { x: P, y: cy, width: cta.w, height: cta.h, rx: cta.h / 2, fill: line });
    T(P + cta.w / 2, cy + cta.h / 2, 'Try it free', (wide ? 26 : 32) * u, { w: 700, fill: onColor(line), a: 'middle' });
    T(wide ? P + cta.w + 20 * u : W - P, wide ? cy + cta.h / 2 : 1022 * u, 'Illustrative chart. Not financial advice.', 15 * u, { fill: ink, a: wide ? 'start' : 'end' });
    return done(S, g);
};

// ---------- bubble & strip: flat primaries, halftone dots, thick outlines, hand lettering ----------
const INK = '#111111', RED = '#E8322B', YEL = '#FFE600', WHITE = '#FFFFFF';
/** Comic palette: fixed whatever the theme, like a printed page. */
const comicLook = (size: Size): Look => ({
    dark: false, accent: RED, cols: [RED, '#444444', '#888888'],
    th: { bg: WHITE, text: INK, muted: '#444444', dim: '#444444', grid: '#999999', border: INK, surface: WHITE, surface2: WHITE, pos: '#00A651', neg: RED },
    fonts: { sans: face('comic', size), num: face('comic', size), display: face('bangers', size) },
});
/** Dot pattern tile used as a halftone fill. */
const halftone = (S: Scene, id: string, size: number, bg: string, dot: string, r: number, rotate = 0) =>
    S.add('pattern', { id, width: size, height: size, patternUnits: 'userSpaceOnUse', patternTransform: rotate ? `rotate(${rotate})` : undefined },
        h('rect', { width: size, height: size, fill: bg }), h('circle', { cx: size / 2, cy: size / 2, r, fill: dot }));
/** Series line with a thick black outline under its colour. */
const inked = (S: Scene, p: number[][], color: string, w: number, o: Record<string, unknown> = {}) => {
    stroke(S, poly(p), INK, w * 2, o);
    stroke(S, poly(p), color, w, o);
};
/** Lettering with a black outline (Bangers). */
const shout = (S: Scene, x: number, y: number, text: string, fs: number, fill: string, rot: number, sw: number) =>
    S.add('text', { x, y, fontSize: fs, fill, stroke: INK, strokeWidth: sw, paintOrder: 'stroke', textAnchor: 'middle', dominantBaseline: 'central', transform: `rotate(${rot} ${x} ${y})`, style: { fontFamily: S.fonts.display, letterSpacing: '0.02em' } }, text);

// one panel: events become speech bubbles with tails at the line, the result sits in a starburst, a caption box sets the scene
export const bubble: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size, comicLook(size)), { m, th, W, H, T, add } = S, u = Math.min(W / 900, H / 560), a = m.anchor;
    const dp = `${S.uid}-bd`, cp = `${S.uid}-bc`, x0 = 54 * u, x1 = W - 64 * u, ybot = H - 74 * u, g = S.geo(x0, x1, H * 0.27, ybot, 'right', x1, 0);
    add('rect', { x: 0, y: 0, width: W, height: H, fill: WHITE });
    halftone(S, dp, 10 * u, '#FFF4B8', '#F0C419', 1.7 * u);
    halftone(S, cp, 8 * u, '#E2F6FF', '#3DB8EA', 2.2 * u, 30);
    add('rect', { x: 14 * u, y: 14 * u, width: W - 28 * u, height: H - 28 * u, fill: `url(#${dp})`, stroke: INK, strokeWidth: 6 * u });
    const main = S.pts(g, 0, S.maxPts(g, 1));
    fillTo(S, main, ybot, `url(#${cp})`);
    add('line', { x1: x0 - 10 * u, x2: x1 + 10 * u, y1: ybot, y2: ybot, stroke: INK, strokeWidth: 4 * u });
    S.xAxis(g);
    for (let i = m.lines.length - 1; i > 0; i--) stroke(S, poly(S.pts(g, i, S.maxPts(g, 1))), S.cols[i], 3.5 * u, { strokeDasharray: S.dashFor(i, u * 1.3) });
    inked(S, main, RED, 5.5 * u);

    const title = spec.title.toUpperCase(), cw = Math.min(W * 0.75, tw(title, 20 * u, 0.62) + 36 * u);
    add('rect', { x: 14 * u, y: 14 * u, width: cw, height: 54 * u, fill: YEL, stroke: INK, strokeWidth: 4 * u });
    T(32 * u, 41 * u, title, fit(title, 20 * u, cw - 36 * u), { w: 700 });
    const up = S.sinceStat >= 0, rising = g.ys(last(m.lines[0].y)) < (g.y0 + g.y1) / 2, bx = W - 150 * u, by = rising ? ybot - 100 * u : g.y0 + 30 * u;
    const starburst = Array.from({ length: 28 }, (_, j) => { const r = j % 2 ? 66 * u : 100 * u, t = j / 28 * 2 * Math.PI - Math.PI / 2; return [bx + Math.cos(t) * r, by + Math.sin(t) * r * 0.78]; });
    add('path', { d: `${poly(starburst)}Z`, fill: YEL, stroke: INK, strokeWidth: 4 * u, strokeLinejoin: 'round' });
    shout(S, bx, by, `${fmtPct(S.sinceStat)}!`, 40 * u, RED, 0, 1.5 * u);
    shout(S, bx, by + (rising ? -125 : 125) * u, up ? 'ZOOM!' : 'THUD!', 60 * u, RED, -10, 2 * u);

    S.marks(false).forEach((e, j) => {
        const px = g.xs(e.t), py = g.ys(e.v), lines = e.label.toUpperCase().split(/\s+/).reduce<string[]>((acc, w) => (acc.length < 2 && (!acc.length || tw(acc[acc.length - 1] + w, 21 * u, 0.6) <= 150 * u) ? [...acc.slice(0, -1), `${acc[acc.length - 1] ?? ''} ${w}`.trim()] : [...acc, w]), []);
        const w = Math.max(...lines.map(l => tw(l, 21 * u, 0.6))) + 56 * u, hh = (lines.length * 26 + 30) * u, cx = Math.max(x0 + w / 2, Math.min(px + 40 * u, x1 - w / 2)), cy = H * 0.2 + (j % 2) * 44 * u;
        add('ellipse', { cx, cy, rx: w / 2, ry: hh / 2, fill: WHITE, stroke: INK, strokeWidth: 3.5 * u });
        add('path', { d: `M${cx + (px - cx) * 0.15 - 14 * u},${cy + hh / 2 - 12 * u}L${px},${py - 12 * u}L${cx + (px - cx) * 0.15 + 14 * u},${cy + hh / 2 - 12 * u}`, fill: WHITE, stroke: INK, strokeWidth: 3.5 * u, strokeLinejoin: 'round' });
        add('ellipse', { cx, cy, rx: w / 2 - 2 * u, ry: hh / 2 - 2 * u, fill: WHITE });
        lines.forEach((l, i) => T(cx, cy + (i - (lines.length - 1) / 2) * 24 * u, l, 21 * u, { w: 700, a: 'middle' }));
    });
    if (a) {
        const px = g.xs(a.t), py = g.ys(a.v), ty = Math.max(py - 101 * u, g.y0 - 20 * u), label = `${ANCHOR_LABEL[a.kind].toUpperCase()}!`, w = tw(label, 18 * u, 0.7) + 40 * u;
        add('line', { x1: px, x2: px, y1: ty + 20 * u, y2: py - 12 * u, stroke: INK, strokeWidth: 3 * u });
        add('path', { d: `M${px - 7 * u},${py - 22 * u}L${px},${py - 10 * u}L${px + 7 * u},${py - 22 * u}`, fill: 'none', stroke: INK, strokeWidth: 3 * u, strokeLinejoin: 'round' });
        add('g', { transform: `rotate(-6 ${px} ${ty})` }, h('rect', { x: px - w / 2, y: ty - 19 * u, width: w, height: 38 * u, fill: WHITE, stroke: INK, strokeWidth: 3 * u }),
            h('text', { x: px, y: ty, fontSize: 18 * u, fontWeight: 700, fill: INK, textAnchor: 'middle', dominantBaseline: 'central' }, label));
    }
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 4 * u });
    S.foot(26 * u);
    return done(S, g);
};

// three panels (before the anchor, the anchor to the next event, after) on one shared value scale, each with a caption and a sound effect
const ACTS = [
    { bg: '#DDF4FF', dot: '#8AD6F4', c: '#00A0DC', cap: YEL }, { bg: '#FFF4B8', dot: '#F0C419', c: '#FFD400', cap: WHITE }, { bg: '#FFE0EF', dot: '#F7A6CE', c: '#E5007E', cap: YEL },
] as const;
export const strip: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size, comicLook(size)), { m, th, k, W, H, T, add } = S, a = m.anchor, L = m.lines[0], M = 14 * Math.min(W / 1200, 1), G = M, fh = 34 * k, tall = H > W * 0.8;
    const c1 = a?.t ?? m.t0 + (m.t1 - m.t0) / 3, c2 = m.events.find(e => e.t > c1)?.t ?? c1 + (m.t1 - c1) / 2, spans: [number, number][] = [[m.t0, c1], [c1, c2], [c2, m.t1]];
    const ph = (H - 2 * M - fh - (tall ? 2 * G : 0)) / (tall ? 3 : 1), pw = tall ? W - 2 * M : (W - 2 * M - 2 * G) / 3;
    const boxes: Box[] = spans.map((_, i) => ({ x: M + (tall ? 0 : i * (pw + G)), y: M + (tall ? i * (ph + G) : 0), w: pw, h: ph }));
    const pu = tall ? Math.min(pw / 760, ph / 150) : Math.min(pw / 380, ph / 450);
    const gs = boxes.map((b, i) => S.geo(b.x + 22 * pu, b.x + b.w - 22 * pu, b.y + (tall ? 52 : 120) * pu, b.y + b.h - 66 * pu, 'right', b.x + b.w, 0, spans[i]));
    add('rect', { x: 0, y: 0, width: W, height: H, fill: WHITE });
    boxes.forEach((b, i) => {
        const g = gs[i], act = ACTS[i], [ta, tb] = spans[i], pid = `${S.uid}-st${i}`, chg = (L.c[nearest(L.t, tb)] / L.c[nearest(L.t, ta)] - 1) * 100;
        halftone(S, pid, 10 * pu, act.bg, act.dot, 1.8 * pu);
        add('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: `url(#${pid})`, stroke: INK, strokeWidth: 5 * pu });
        S.clip(`p${i}`, { x: b.x, y: b.y, width: b.w, height: b.h }, () => {
            add('line', { x1: b.x + 12 * pu, x2: b.x + b.w - 12 * pu, y1: g.y1, y2: g.y1, stroke: INK, strokeWidth: 3 * pu });
            for (let j = m.lines.length - 1; j > 0; j--) stroke(S, poly(S.pts(g, j, S.maxPts(g, 1))), S.cols[j], 3.5 * pu, { strokeDasharray: S.dashFor(j, pu * 1.3) });
            inked(S, S.pts(g, 0, S.maxPts(g, 1)), act.c, 5 * pu);
            S.trades(g);
        });
        for (const e of S.marks(false).filter(e => e.t >= ta && e.t < tb)) {
            const x = g.xs(e.t), y = g.ys(e.v), label = (e.short ?? e.label).toUpperCase(), w = tw(label, 14 * pu, 0.62) + 14 * pu, lx = Math.max(b.x + 8 * pu, Math.min(x - w / 2, b.x + b.w - w - 8 * pu));
            add('rect', { x: lx, y: y - 44 * pu, width: w, height: 22 * pu, fill: WHITE, stroke: INK, strokeWidth: 3 * pu });
            T(lx + w / 2, y - 33 * pu, label, 14 * pu, { w: 700, a: 'middle' });
            add('circle', { cx: x, cy: y, r: 6 * pu, fill: WHITE, stroke: INK, strokeWidth: 3 * pu });
        }
        if (a && i === 1) add('circle', { cx: g.xs(a.t), cy: g.ys(a.v), r: 9 * pu, fill: WHITE, stroke: INK, strokeWidth: 3 * pu });
        const cap = [i === 1 && a ? `${ANCHOR_LABEL[a.kind].toUpperCase()} ${fmtDay(a.t).toUpperCase()}.` : `${fmtDay(ta).toUpperCase()}.`, `${L.label.toUpperCase()} ${chg >= 0 ? 'UP' : 'DOWN'} ${Math.abs(chg).toFixed(1)}%.`];
        const cw = Math.min(b.w, Math.max(...cap.map(l => tw(l, 18 * pu, 0.6))) + 28 * pu);
        add('rect', { x: b.x, y: b.y, width: cw, height: 64 * pu, fill: act.cap, stroke: INK, strokeWidth: 4 * pu });
        cap.forEach((l, j) => T(b.x + 14 * pu, b.y + (21 + j * 24) * pu, l, fit(l, 18 * pu, cw - 20 * pu), { w: 700 }));
        const sfx = chg > 3 ? 'WHOOSH!' : chg < -3 ? 'WHUMP!' : 'TAP TAP';
        shout(S, b.x + b.w * 0.55, chg < 0 ? g.y0 + 30 * pu : g.y1 - 50 * pu, sfx, fit(sfx, 56 * pu, b.w * 0.8), act.c, chg < 0 ? 6 : -8, 2 * pu);
        T(b.x + 22 * pu, g.y1 + 28 * pu, `${fmtDay(ta)} – ${fmtDay(tb)}`.toUpperCase(), 16 * pu, { w: 700 });
    });
    if (m.lines.length > 1) legend(S, W - M - 12 * k, boxes[2].y + 84 * pu, 14 * pu);
    const hi = hover == null ? -1 : spans.findIndex(([ta, tb]) => hover >= ta && hover <= tb);
    if (hi >= 0) S.tooltip(gs[hi], hover, { cross: true, rx: 4 * pu });
    S.foot(M + 4 * k);
    return done(S, gs[0], tall ? () => null : vx => { const i = gs.findIndex(g => vx >= g.x0 && vx <= g.x1); return i < 0 ? null : spans[i][0] + (vx - gs[i].x0) / (gs[i].x1 - gs[i].x0) * (spans[i][1] - spans[i][0]); });
};

// ---------- accent-driven layouts: the spec's accent colours them, unlike the fixed-palette styles above ----------
const accentOf = (spec: ChartSpec) => spec.theme.series?.[0]?.color ?? spec.theme.accent;
const kicker = (S: Scene, x: number, y: number, fs: number) => {
    const { m } = S, names = m.lines.map(l => l.label).join(' vs '), c = m.data.stats.change_pct;
    S.T(x, y, names, fs, { w: 700 });
    x += tw(names, fs, 0.62) + 10 * S.k;
    S.rich(x, y, [{ p: priceParts(S.lastPrice) }], fs, { w: 500 });
    x += S.bigW(S.lastPrice, fs) + 10 * S.k;
    S.add('path', { d: tri(x + 4 * S.k, y, 7.5 * S.k, c >= 0), fill: S.pctColor(c) });
    S.T(x + 10 * S.k, y, `${fmtPct(c)} over the range`, fs, { w: 600, fill: S.pctColor(c) });
};

// ---------- rule: a headline leads, axis labels ride on full-width rules, events carry a two-line date caption ----------
export const rule: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', plex = face('plex', size);
    const t: Tone = dark ? { bg: '#111214', ink: '#F2F0EC', muted: '#A29E97', grid: '#2A2B2F', line: accentOf(spec), soft: '#1A1B1E' } : { bg: '#FFFFFF', ink: '#121212', muted: '#66625B', grid: '#E4E1DA', line: accentOf(spec), soft: '#F4F2EE' };
    const S = scene(spec, data, size, lookOf(t, dark, { fonts: { sans: plex, num: plex }, th: { pos: dark ? '#4CC58A' : '#11784A' } }));
    const { m, th, A, k, W, H, T, add } = S, P = 20 * k, xr = W - P, x1 = xr - 72 * k, y0 = P + 76 * k, y1 = H - P - 46 * k, laneH = 30 * k;
    S.frame();
    add('rect', { x: 0, y: 0, width: W, height: 3 * k, fill: A.line });
    kicker(S, P, P + 8 * k, 12 * k);
    T(W - P, P + 8 * k, S.subtitle, 12 * k, { fill: th.muted, a: 'end' });
    T(P, P + 34 * k, spec.title, fit(spec.title, 19 * k, W - 2 * P), { w: 600, ls: '-0.01em' });
    T(P, P + 56 * k, m.pct ? 'Change since the start of the range' : `Price in US dollars, ${RES_LABEL[data.resolution]}`, 12.5 * k, { fill: th.muted });
    if (m.lines.length > 1) legend(S, xr, P + 56 * k, 12 * k);

    const xs = (tm: number) => P + (tm - m.t0) / (m.t1 - m.t0) * (x1 - P), placed = place(xs, xr, S.marks(true), 11 * k, 2, 6 * k);
    const lanes = Math.max(0, ...placed.map(p => p.lane + 1)), g = S.geo(P, x1, y0 + lanes * laneH + 8 * k, y1 - 6 * k, 'left', P, xr - P + 6 * k);
    S.yAxis(g, { rule: { x2: xr, dash: '' }, dy: -7 * k, badge: false, avoid: m.lines.map(l => g.ys(last(l.y)) + 7 * k) });
    add('line', { x1: P, x2: xr, y1, y2: y1, stroke: th.text, strokeWidth: 1.25 * k });
    S.xAxis({ ...g, y1: y1 - 5 * k });
    const top = (p: typeof placed[number]) => y0 + Math.max(0, p.lane) * laneH;
    for (const p of placed) add('line', { x1: p.x, x2: p.x, y1: top(p) + 2 * k, y2: p.e.acc ? y1 : g.ys(p.e.v) - 5 * k, stroke: p.e.acc ? A.line : th.muted, strokeWidth: (p.e.acc ? 1.25 : 0.75) * k });
    S.compare(g, 1, false);
    stroke(S, poly(S.pts(g, 0, S.maxPts(g, 1))), A.line, 2.25 * k, { strokeDasharray: S.dashFor(0, k) });
    for (const p of placed) {
        add('circle', { cx: p.x, cy: g.ys(p.e.v), r: (p.e.acc ? 3.5 : 3) * k, fill: p.e.acc ? A.line : th.bg, stroke: th.text, strokeWidth: p.e.acc ? 0 : 1.25 * k });
        if (p.lane < 0) continue;
        const tx = p.x + (p.flip ? -5 : 5) * k, al = p.flip ? 'end' : 'start';
        T(tx, top(p) + 8 * k, fmtDay(p.e.t), 10.5 * k, { fill: th.muted, a: al });
        T(tx, top(p) + 21 * k, p.label, 11 * k, { w: 600, fill: p.e.acc ? A.line : th.text, a: al });
    }
    if (m.lines.length > 1) endLabels(S, g, { dx: 8 * k, fs: 12 * k });
    else {
        const ye = g.ys(last(m.lines[0].y));
        add('circle', { cx: x1, cy: ye, r: 3.5 * k, fill: A.line });
        T(x1 + 8 * k, ye - 7 * k, fmtPct(S.sinceStat), 15 * k, { w: 700, fill: A.line });
        T(x1 + 8 * k, ye + 9 * k, S.sinceLabel.toLowerCase(), 10 * k, { fill: th.muted });
    }
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 4 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- block: the page is a flat tint of the accent, black ink on top; one huge number and a numbered event key beside a solid area ----------
export const block: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', acc = accentOf(spec), bg = mix(acc, dark ? '#000000' : '#FFFFFF', dark ? 0.8 : 0.84), ink = dark ? '#FFFFFF' : '#111111', archivo = face('archivo', size);
    const t: Tone = { bg, ink, muted: mix(ink, bg, 0.3), grid: mix(ink, bg, 0.86), line: ink, soft: mix(acc, bg, dark ? 0.3 : 0.45) };
    const S = scene(spec, data, size, lookOf(t, dark, { cols: [ink, mix(ink, bg, 0.45), mix(ink, bg, 0.65)], fonts: { sans: archivo, display: archivo } }));
    const { m, th, A, k, W, H, T, add } = S, P = 22 * k, LW = 232 * k, x0 = P + LW, x1 = W - P - 64 * k, y0 = P + 40 * k, y1 = H - P - 46 * k, a = m.anchor, c = data.stats.change_pct;
    S.frame();
    const names = m.lines.map(l => l.label.toUpperCase()).join(' / '), pct = fmtPct(S.sinceStat);
    T(P, P + 10 * k, names, fit(names, 15 * k, LW - 28 * k), { w: 800, ls: '0.02em' });
    T(P - 3 * k, P + 70 * k, pct, Math.min(74 * k, (LW - 20 * k) / (pct.length * 0.45)), { w: 900, font: 'display', ls: '-0.02em', style: { fontStretch: 'extra-condensed' } });
    T(P, P + 112 * k, `${S.sinceLabel.toLowerCase()}${a ? ` ${fmtDay(a.t)}` : ''}`, 13 * k, { w: 700 });
    add('line', { x1: P, x2: P + LW - 28 * k, y1: P + 130 * k, y2: P + 130 * k, stroke: th.text, strokeWidth: 1.5 * k });
    S.rich(P, P + 152 * k, [{ p: priceParts(S.lastPrice) }], 20 * k, { w: 700 });
    add('path', { d: tri(P + 4 * k, P + 175 * k, 8 * k, c >= 0), fill: th.text });
    T(P + 12 * k, P + 175 * k, fmtPct(c), 12.5 * k, { w: 700 });
    T(P + 12 * k + tw(fmtPct(c), 12.5 * k, 0.6) + 6 * k, P + 175 * k, 'over the range', 12.5 * k, { fill: th.muted });
    const events = m.events, rows = Math.max(0, Math.min(events.length, Math.floor((H - P - 40 * k - (P + 206 * k)) / (21 * k))));
    events.slice(0, rows).forEach((e, j) => {
        const y = P + 206 * k + j * 21 * k, fs = fit(e.label, 12 * k, LW - 30 * k);
        add('circle', { cx: P + 8 * k, cy: y, r: 8 * k, fill: th.text });
        T(P + 8 * k, y + 0.5, String(j + 1), 10 * k, { w: 700, fill: th.bg, a: 'middle' });
        T(P + 22 * k, y, e.label, fs, { w: 600 });
        const dx = P + 22 * k + tw(e.label, fs, 0.6) + 6 * k;
        if (dx + 40 * k < P + LW) T(dx, y, fmtDay(e.t), 11 * k, { fill: th.muted });
    });

    const g = S.geo(x0, x1, y0 + 26 * k, y1 - 4 * k, 'right', x1, 0), main = S.pts(g, 0, S.maxPts(g, 1)), ye = g.ys(last(m.lines[0].y));
    S.yAxis(g, { rule: { dash: '' }, badge: false, avoid: [ye] });
    fillTo(S, main, y1, t.soft);
    if (a) {
        const px = g.xs(a.t), label = ANCHOR_LABEL[a.kind];
        add('line', { x1: px, x2: px, y1: y0, y2: y1, stroke: th.text, strokeWidth: 1.5 * k });
        add('rect', { x: px, y: y0, width: tw(label, 10.5 * k, 0.62) + 12 * k, height: 17 * k, fill: th.text });
        T(px + 6 * k, y0 + 8.5 * k, label, 10.5 * k, { w: 700, fill: th.bg });
    }
    S.compare(g, 1, false);
    stroke(S, poly(main), th.text, 2.75 * k, { strokeDasharray: S.dashFor(0, k) });
    add('line', { x1: x0, x2: x1, y1, y2: y1, stroke: th.text, strokeWidth: 1.5 * k });
    S.xAxis({ ...g, y1: y1 - 5 * k });
    let prev: number[] | undefined;
    events.forEach((e, j) => {
        const x = g.xs(e.t), by = g.ys(e.v);
        let y = by;
        if (prev && Math.abs(prev[0] - x) < 18 * k && Math.abs(prev[1] - y) < 18 * k) y = prev[1] - 19 * k;
        if (y !== by) add('line', { x1: x, x2: x, y1: y, y2: by, stroke: th.text });
        add('circle', { cx: x, cy: y, r: 8 * k, fill: th.text, stroke: th.bg, strokeWidth: 1.5 * k });
        T(x, y + 0.5, String(j + 1), 10 * k, { w: 700, fill: th.bg, a: 'middle' });
        prev = [x, y];
    });
    if (m.lines.length > 1) endLabels(S, g, { dx: 8 * k, fs: 11 * k });
    else {
        add('circle', { cx: x1, cy: ye, r: 4.5 * k, fill: th.text, stroke: th.bg, strokeWidth: 2 * k });
        add('rect', { x: x1 + 3 * k, y: ye - 8.5 * k, width: W - P - x1 - 3 * k, height: 17 * k, rx: 2 * k, fill: th.text });
        S.rich(x1 + 7 * k, ye, [{ p: priceParts(S.lastPrice), fill: th.bg }], 10.5 * k, { w: 700 });
    }
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 2 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- split: the anchor splits the chart; history in grey, the period after it in the accent with a tinted band and the headline number ----------
export const split: Direction = (spec, data, size, hover) => {
    const dark = spec.theme.mode === 'dark', schibsted = face('schibsted', size), hist = dark ? '#7A7771' : '#8E8A82';
    const t: Tone = dark ? { bg: '#121315', ink: '#F1F0EE', muted: '#A3A09A', grid: '#3A3B40', line: accentOf(spec), soft: '#1B1C1F' } : { bg: '#FAFAF7', ink: '#141414', muted: '#66635D', grid: '#D6D3CB', line: accentOf(spec), soft: '#F0EFE9' };
    const S = scene(spec, data, size, lookOf(t, dark, { tabular: false, fonts: { sans: schibsted, num: schibsted }, th: { pos: dark ? '#4CC58A' : '#11784A' } }));
    const { m, th, A, k, W, H, T, add } = S, P = 20 * k, x1 = W - P - 60 * k, y0 = P + 32 * k, y1 = H - P - 42 * k, rail = 26 * k, L = m.lines[0], a = m.anchor;
    S.frame();
    kicker(S, P, P + 10 * k, 14 * k);
    T(W - P, P + 10 * k, S.subtitle, 12 * k, { fill: th.muted, a: 'end' });
    const ybot = y1 - rail - 8 * k, g = S.geo(P, x1, y0 + 58 * k, ybot, 'right', x1 + 2 * k, 0), cut = a?.t ?? m.t0 + 0.75 * (m.t1 - m.t0), px = g.xs(cut), ye = g.ys(last(L.y));
    const gain = a ? S.sinceStat : (last(L.c) / L.c[nearest(L.t, cut)] - 1) * 100, gid = `${S.uid}-sg`;
    add('rect', { x: px, y: y0, width: x1 - px, height: y1 - y0, fill: A.line, fillOpacity: dark ? 0.1 : 0.07 });
    S.yAxis(g, { rule: { dash: `${k} ${3 * k}` }, badge: false, avoid: [ye] });
    add('line', { x1: P, x2: x1, y1, y2: y1, stroke: th.grid });
    add('line', { x1: px, x2: px, y1: y0, y2: y1, stroke: A.line, strokeWidth: 1.25 * k });
    T(px + 10 * k, y0 + 18 * k, fmtPct(gain), 30 * k, { w: 800, fill: A.line, ls: '-0.01em' });
    T(px + 10 * k, y0 + 42 * k, a ? `${S.sinceLabel.toLowerCase()}, ${fmtDay(a.t)}` : `since ${fmtDay(cut)}`, 11.5 * k, { w: 500, fill: th.muted });
    add('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 }, h('stop', { offset: 0, stopColor: A.line, stopOpacity: 0.2 }), h('stop', { offset: 1, stopColor: A.line, stopOpacity: 0 }));
    const before = S.pts({ ...g, tb: cut }, 0, S.maxPts(g, 1)), after = S.pts({ ...g, ta: cut }, 0, S.maxPts(g, 1));
    fillTo(S, after, ybot + 4 * k, `url(#${gid})`);
    S.compare(g, 1, false);
    stroke(S, poly(before), hist, 1.75 * k);
    stroke(S, poly(after), A.line, 2.75 * k, { strokeDasharray: S.dashFor(0, k) });

    const railY = y1 - rail / 2 - k;
    for (const p of place(g.xs, x1 + 50 * k, S.marks(false), 11 * k, 1, 10 * k)) {
        const y = g.ys(p.e.v), s = 4.5 * k;
        add('line', { x1: p.x, x2: p.x, y1: y + 4 * k, y2: railY - 6 * k, stroke: th.muted, strokeDasharray: `${k} ${2.5 * k}` });
        add('circle', { cx: p.x, cy: y, r: 3 * k, fill: th.bg, stroke: p.e.t >= cut ? A.line : hist, strokeWidth: 1.5 * k });
        add('path', { d: `M${p.x},${railY - s}L${p.x + s},${railY}L${p.x},${railY + s}L${p.x - s},${railY}Z`, fill: th.text });
        if (p.lane >= 0) T(p.x + (p.flip ? -9 : 9) * k, railY, p.label, 11 * k, { w: 700, a: p.flip ? 'end' : 'start' });
    }
    S.xAxis({ ...g, y1: y1 - 5 * k });
    if (m.lines.length > 1) endLabels(S, g, { dx: 8 * k, fs: 11.5 * k });
    else {
        add('circle', { cx: x1, cy: ye, r: 4 * k, fill: A.line, stroke: th.bg, strokeWidth: 2 * k });
        S.rich(x1 + 8 * k, ye, [{ p: priceParts(S.lastPrice), fill: A.line }], 11.5 * k, { w: 700 });
    }
    S.trades(g);
    S.tooltip(g, hover, { cross: true, rx: 8 * k });
    S.foot(P);
    return done(S, g);
};

export const STYLES: Record<Variant, Direction> = {
    hairline, heat, report, paper, candle, hatch, margin, lime, cobalt, yellow, mint, bubble, strip, rule, block, split,
};
/** The variants the canvas chart and `plotline-svg.ts` draw; every other variant comes from this registry. */
export const PLOTLINE_VARIANTS: ReadonlySet<Variant> = new Set(['heat', 'hairline', 'report']);
/** True for the names in the registry, so `?style=` only ever selects a real renderer. */
export const isStyle = (s: string | null): s is Variant => s !== null && Object.hasOwn(STYLES, s);
