'use client';
// Paper (3a), candle (3b), hatch (3c), margin (3d), lime (3e) and cobalt (3f) on the canvas: the designs of lib/charts/styles.tsx, with wheel zoom, drag pan and a crosshair.
import { useEffect, useMemo, useRef } from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import {
    ANCHOR_LABEL, RES_LABEL, accOf, buildModel, clusterTrades, domainOf, fmtAxis, fmtDay, fmtPct, fmtPctTick, fmtPrice, fmtSignedUsd, fmtSpan, fmtStamp,
    lowerBound, mix, nearest, nice, onColor, paletteOf, priceParts, probe, seriesColors, timeTicks, type Model, type Palette, type Part,
} from '@/lib/charts/model';
import { tri } from '@/lib/charts/directions';
import { barsOf, drawdown, fit, last, movAvg, place, wrap, type Mark } from '@/lib/charts/layout';
import { BLACK, COBALT, HATCH, LIME, MARGIN, PAPER, YELLOW, type Tone } from '@/lib/charts/styles';
import { kit } from './canvasKit';
import { fitY, useCanvasView, type Frame } from './useCanvasView';

type Run = { p: Part[] | string; fill?: string; w?: number };
type Role = 'sans' | 'num' | 'display';
type Align = 'start' | 'middle' | 'end';
type Geo = { x0: number; x1: number; y0: number; y1: number; lo: number; hi: number; xs: (t: number) => number; ys: (v: number) => number; side: 'left' | 'right'; ax: number; aw: number; step: number };
type Scene = ReturnType<typeof makeScene>;
const Y_EASE = 14, MA_BARS = 7;

type Look = { tone?: Tone; th?: Partial<Palette>; cols?: string[]; fonts?: Partial<Record<Role, string>> };
type Faces = Record<'plex' | 'news' | 'archivo' | 'bric' | 'geist' | 'mono', string>;
/** Per style: its tone (page, ink, line, tint), series colours and typefaces, as in lib/charts/styles.tsx. */
const LOOKS: Record<string, (dark: boolean, f: Faces) => Look> = {
    paper: (d, f) => { const t = PAPER[+d]; return { tone: t, cols: [t.line, t.muted, '#A8742C'], fonts: { sans: f.plex, num: f.plex, display: f.news } }; },
    hatch: (d, f) => { const t = HATCH[+d]; return { tone: t, th: { pos: t.ink, neg: t.muted }, cols: [t.ink, mix(t.ink, t.bg, 0.35), mix(t.ink, t.bg, 0.55)], fonts: { sans: f.plex, num: f.plex, display: f.news } }; },
    margin: (d, f) => { const t = MARGIN[+d]; return { tone: t, cols: [t.ink, t.muted, t.b], fonts: { sans: f.plex, num: f.plex, display: f.news } }; },
    lime: (d, f) => { const t = LIME[+d]; return { tone: t, cols: d ? [t.line, '#FFFFFF', '#FF7A59'] : [t.ink, '#FFFFFF', '#4A5A12'], fonts: { sans: f.archivo, display: f.archivo } }; },
    cobalt: (d, f) => { const t = COBALT[+d]; return { tone: t, cols: d ? ['#FFFFFF', YELLOW, '#FF9AB8'] : [t.line, '#D99A00', '#D6336C'], fonts: { sans: f.bric, display: f.bric } }; },
};

function makeScene(f: Frame, o: { m: Model; spec: ChartSpec; data: ChartData; wordmark: boolean; css: (n: string) => string; hover: number | null; lo: number; hi: number }) {
    const { ctx, W, H, a, b } = f, { m, spec, data, hover } = o, k = W / 800, dark = spec.theme.mode === 'dark';
    const { seg, box, dot, text, width } = kit(ctx);
    const fam = (v: string, fb: string) => [o.css(v), fb].filter(Boolean).join(', ');
    const faces = {
        plex: fam('--font-plex', "'IBM Plex Sans', sans-serif"), news: fam('--font-newsreader', "'Newsreader', serif"), archivo: fam('--font-archivo', "'Archivo', sans-serif"),
        bric: fam('--font-bricolage', "'Bricolage Grotesque', sans-serif"), geist: fam('--font-geist-sans', "'Geist', sans-serif"), mono: fam('--font-geist-mono', "'Geist Mono', monospace"),
    };
    const look = LOOKS[spec.variant]?.(dark, faces) ?? {}, tone = look.tone;
    const th = tone
        ? { ...paletteOf(dark), bg: tone.bg, text: tone.ink, muted: tone.muted, dim: tone.muted, grid: tone.grid, border: tone.grid, surface: tone.soft, surface2: tone.bg, ...look.th }
        : paletteOf(dark);
    const A = accOf(tone ? tone.line : spec.theme.series?.[0]?.color ?? spec.theme.accent, th.bg, dark);
    const cols = look.cols ?? seriesColors(th, A.line).map((c, i) => { const custom = spec.theme.series?.[i]?.color; return custom ? accOf(custom, th.bg, dark).line : c; });
    const fonts: Record<Role, string> = { sans: faces.geist, num: faces.mono, display: faces.geist, ...look.fonts };
    const F = (fs: number, role: Role, w = 400, italic = false) => `${italic ? 'italic ' : ''}${w} ${fs}px ${fonts[role]}`;
    const dashFor = (i: number, kk: number) => { const l = spec.theme.series?.[i]?.line; return l === 'solid' || (!l && !i) ? [] : [8 * kk, 5 * kk]; };
    const pctColor = (p: number) => (p >= 0 ? th.pos : th.neg);
    const subtitle = `${fmtSpan(m.t0, m.t1)} · ${RES_LABEL[data.resolution]}`;

    const T = (x: number, y: number, s: string, fs: number, p: { w?: number; fill?: string; a?: Align; font?: Role; ls?: number; italic?: boolean; stretch?: CanvasFontStretch } = {}) => {
        ctx.letterSpacing = `${(p.ls ?? 0) * fs}px`;
        ctx.fontStretch = p.stretch ?? 'normal';
        text(s, x, y, F(fs, p.font ?? 'sans', p.w, p.italic), p.fill ?? th.text, p.a === 'middle' ? 'center' : p.a ?? 'start');
        ctx.letterSpacing = '0px';
        ctx.fontStretch = 'normal';
    };
    // Coloured runs with subscript parts for sub-cent prices (0.0₄101); returns the drawn width
    const R = (x: number, y: number, runs: Run[], fs: number, p: { a?: Align; font?: Role } = {}) => {
        const segs = runs.flatMap(r => (typeof r.p === 'string' ? [r.p] : r.p).map(q => ({ s: typeof q === 'string' ? q : q.sub, sub: typeof q !== 'string', r })));
        const fo = (g: (typeof segs)[number]) => F(g.sub ? fs * 0.72 : fs, p.font ?? 'sans', g.r.w);
        const total = segs.reduce((acc, g) => acc + width(g.s, fo(g)), 0);
        let cx = p.a === 'end' ? x - total : p.a === 'middle' ? x - total / 2 : x;
        for (const g of segs) { text(g.s, cx, y + (g.sub ? fs * 0.28 : 0), fo(g), g.r.fill ?? th.text); cx += width(g.s, fo(g)); }
        return total;
    };
    const stroke = (p: number[][], color: string, w: number, dash: number[] = []) => {
        ctx.beginPath();
        p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
        ctx.setLineDash([]);
    };
    const frame = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.textBaseline = 'middle';
        box(0.5, 0.5, W - 1, H - 1, 16, th.bg, th.border);
    };
    /** False for a y outside the plot (after a manual y zoom), so markers and labels there are left out. */
    const inY = (g: Geo, y: number) => y >= g.y0 - 6 * k && y <= g.y1 + 6 * k;
    const clip = (g: Geo, draw: () => void, tall = false) => {
        ctx.save(); ctx.beginPath(); ctx.rect(g.x0, tall ? 0 : g.y0 - 6 * k, g.x1 - g.x0, tall ? H : g.y1 - g.y0 + 6 * k); ctx.clip(); draw(); ctx.restore();
    };

    /** Plot box over the visible window; the y range is the eased one. */
    const geo = (x0: number, x1: number, y0: number, y1: number, side: Geo['side'], ax: number, aw: number): Geo => ({
        x0, x1, y0, y1, lo: o.lo, hi: o.hi, side, ax, aw, step: 1,
        xs: t => x0 + ((t - a) / (b - a)) * (x1 - x0), ys: v => y1 - ((v - o.lo) / (o.hi - o.lo)) * (y1 - y0),
    });
    // Points on a fixed index grid (multiples of the stride) so panning never changes which candles are sampled
    const pts = (g: Geo, i: number, perPx: number, ta = a, tb = b) => {
        const { t, y } = m.lines[i], A0 = Math.max(a, ta), B0 = Math.min(b, tb);
        if (B0 <= A0) return [];
        const lo = Math.max(0, lowerBound(t, A0) - 1), hi = Math.min(t.length, lowerBound(t, B0) + 1);
        const step = Math.max(1, Math.ceil((hi - lo) / Math.max(8, Math.floor((g.x1 - g.x0) * perPx)))), idx: number[] = [];
        for (let j = lo - (lo % step); j < hi; j += step) idx.push(j);
        if (idx[idx.length - 1] !== hi - 1) idx.push(hi - 1);
        return idx.map(j => [g.xs(t[j]), g.ys(y[j])]);
    };

    const axisLabel = (g: Geo, v: number, y: number, fs: number, fill: string) => {
        const right = g.side === 'right', x = right ? g.ax + 6 * k : g.ax + g.aw - 6 * k;
        R(x, y, [{ p: m.pct ? fmtPctTick(v) : fmtAxis(v, g.step), fill }], fs, { a: right ? 'start' : 'end', font: 'num' });
    };
    /** Value-axis ticks; `rule` adds a gridline per tick, `dy` lifts labels off it, ticks near an `avoid` y are left out (end-of-line labels). */
    const yAxis = (g: Geo, p: { rule?: { x2?: number; dash?: number[] }; dy?: number; badge?: boolean; avoid?: number[] } = {}) => {
        const nt = nice(g.lo, g.hi, 4);
        g.step = nt.step;
        nt.t.forEach(t => {
            const y = g.ys(t);
            if (y < g.y0 - 2 || y > g.y1 + 2) return;
            const clash = p.badge !== false && m.anchor && Math.abs(y - g.ys(m.anchor.v)) < 12 * k;   // the anchor badge sits on this axis
            if (p.rule) seg(g.x0, y, p.rule.x2 ?? g.x1, y, th.grid, p.rule.dash ?? [2 * k, 4 * k]);
            if (!clash && !p.avoid?.some(v => Math.abs(v - y) < 14 * k)) axisLabel(g, t, y + (p.dy ?? 0), 11 * k, th.muted);
        });
        if (m.pct && !p.rule) seg(g.x0, g.ys(0), g.x1, g.ys(0), th.grid, [2 * k, 3 * k]);
    };
    const xAxis = (g: Geo, p: { font?: Role; y?: number } = {}) =>
        timeTicks(a, b, Math.max(2, Math.floor((g.x1 - g.x0) / (72 * k)))).forEach(tk => {
            const x = g.xs(tk.t);
            if (x >= g.x0 + 18 * k && x <= g.x1 - 18 * k) T(x, (p.y ?? g.y1) + 16 * k, tk.label, 11 * k, { fill: th.muted, a: 'middle', font: p.font });
        });
    const compare = (g: Geo, perPx: number, w = 1.75 * k) => {
        for (let i = m.lines.length - 1; i >= 1; i--) stroke(pts(g, i, perPx), cols[i], w, dashFor(i, k));
    };
    /** Polygon between a polyline and the horizontal level `y`. */
    const fillTo = (p: number[][], y: number, fill: string, alpha = 1) => {
        if (p.length < 2) return;
        ctx.beginPath();
        p.forEach(([x, py], i) => (i ? ctx.lineTo(x, py) : ctx.moveTo(x, py)));
        ctx.lineTo(last(p)[0], y); ctx.lineTo(p[0][0], y); ctx.closePath();
        ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.fill(); ctx.globalAlpha = 1;
    };
    // Wallet overlay: average buy line, buys as up-triangles under the line, sells as down-triangles above it
    const trades = (g: Geo) => {
        if (m.avgBuy) {
            const y = g.ys(m.avgBuy.v);
            clip(g, () => seg(g.x0, y, g.x1, y, A.line, [1.5 * k, 3 * k], 1, 1.25 * k));
            if (inY(g, y)) R(g.x1 - 8 * k, y < g.y0 + 16 * k ? y + 12 * k : y - 12 * k, [{ p: 'Avg buy ', fill: th.muted }, { p: priceParts(m.avgBuy.price), w: 500 }], 10.5 * k, { a: 'end' });
        }
        const marks = clusterTrades(m, g.xs, 10 * k);
        for (const kind of ['buy', 'sell'] as const) {
            const d = marks.filter(t => t.kind === kind && t.x >= g.x0 && t.x <= g.x1 && inY(g, g.ys(t.v))).map(t => { const sz = t.size * k; return tri(t.x, g.ys(t.v) + (kind === 'buy' ? 1 : -1) * sz * 0.9, sz, kind === 'buy'); }).join('');
            if (!d) continue;
            const p = new Path2D(d);
            ctx.fillStyle = kind === 'buy' ? th.pos : th.neg; ctx.fill(p);
            ctx.strokeStyle = th.bg; ctx.lineWidth = 1.25 * k; ctx.lineJoin = 'round'; ctx.stroke(p);
        }
    };
    /** Annotations inside the view in time order, plus the anchor ("Shared" / "Published") flagged `acc`. */
    const marks = (dated: boolean, withAnchor = true): Mark[] => [
        ...(withAnchor && m.anchor ? [{ t: m.anchor.t, v: m.anchor.v, label: ANCHOR_LABEL[m.anchor.kind] + (dated ? ` · ${fmtDay(m.anchor.t)}` : ''), acc: true }] : []), ...m.events,
    ].filter(e => e.t >= a && e.t <= b).sort((x, y) => x.t - y.t);
    // Event pills along a lane above the plot, shortened when they'd collide, dropped to a bare dot if still colliding
    const pills = (g: Geo, laneY: number, withAnchor = true) => {
        const fs = 10.5 * k, font = F(fs, 'sans', 500), taken: number[][] = [];
        const fitLab = (lab: string, ex: number) => { const w = width(lab, font) + 16 * k, L = Math.min(ex - 8 * k, g.x1 - w); return { w, L, clash: taken.some(t => L < t[1] + 8 * k && L + w > t[0]) }; };
        marks(false, withAnchor).forEach(e => {
            const ex = g.xs(e.t), ey = g.ys(e.v);
            if (!inY(g, ey)) return;
            let lab = e.label, p = fitLab(lab, ex);
            if (p.clash && e.short) { lab = e.short; p = fitLab(lab, ex); }
            if (!p.clash) {
                taken.push([p.L, p.L + p.w]);
                seg(ex, laneY + 21 * k, ex, ey - 5 * k, th.text, [], 0.25);
                box(p.L, laneY, p.w, 20 * k, 10 * k, e.acc ? A.line : th.surface, e.acc ? undefined : th.border);
                T(p.L + 8 * k, laneY + 10 * k, lab, fs, { w: 500, fill: e.acc ? onColor(A.line) : th.text });
            }
            dot(ex, ey, 3 * k, th.bg, th.text, 1.25 * k);
        });
    };
    // Right-aligned legend on one row: swatch (dashed for comparison series) then label, primary leftmost
    const legend = (xr: number, y: number, fs: number) => {
        for (let i = m.lines.length - 1; i >= 0; i--) {
            const label = m.lines[i].label;
            T(xr, y, label, fs, { fill: th.muted, a: 'end' });
            const x = xr - width(label, F(fs, 'sans')) - 6 * k;
            seg(x - 16 * k, y, x, y, cols[i], i ? [3 * k, 2.5 * k] : [], 1, 2 * k);
            xr = x - 30 * k;
        }
    };
    const word = (xr: number, y: number, fs: number) => {
        const mx = xr - width('plotline', F(fs, 'sans', 600)) - fs * 1.5;
        T(xr, y, 'plotline', fs, { w: 600, a: 'end' });
        stroke([[mx, y + fs * 0.35], [mx + fs * 0.4, y - fs * 0.05], [mx + fs * 0.7, y + fs * 0.15], [mx + fs * 1.1, y - fs * 0.4]], A.line, Math.max(1.5, fs * 0.14));
    };
    /** Footer row: attribution left, wordmark right (free plan), wallet summary between. */
    const foot = (P: number) => {
        const y = H - P - 4 * k, xr = W - P, w = m.wallet, sep = { p: ' · ', fill: th.muted };
        T(P, y, 'Data by CoinGecko API', 10.5 * k, { fill: th.muted });
        if (o.wordmark) word(xr, y, 11.5 * k);
        if (!w) return;
        const pnl = (label: string, v: number): Run[] => [{ p: `${label} `, fill: th.muted }, { p: fmtSignedUsd(v), fill: pctColor(v), w: 500 }];
        const counts: Run[] = xr - P >= 700 ? [{ p: `${w.buys} buys`, fill: th.pos, w: 500 }, { p: ' ', fill: th.muted }, { p: `${w.sells} sells`, fill: th.neg, w: 500 }, sep] : [];
        R((P + xr) / 2, xr - P < 440 * k ? y - 18 * k : y, [...counts, ...pnl('Realized', w.realized), sep, ...pnl('Unrealized', w.unrealized)], 10.5 * k, { a: 'middle' });
    };
    // Crosshair + a dot per series + a table box
    const tooltip = (g: Geo, rx: number, cross = true) => {
        if (hover === null) return;
        const p = probe(m, hover), hx = g.xs(p.t), L0 = m.lines[0];
        if (hx < g.x0 || hx > g.x1) return;
        const hy = g.ys(L0.y[nearest(L0.t, p.t)]);
        if (cross) seg(hx, g.y0 - 6 * k, hx, g.y1, th.text, [], 0.3);
        m.lines.forEach((l, i) => { const y = g.ys(l.y[nearest(l.t, p.t)]); if (inY(g, y)) dot(hx, y, (i ? 3.5 : 4.5) * k, i ? cols[i] : dark ? '#FFFFFF' : th.text, th.bg, 2 * k); });
        const sinceLabel = m.anchor ? `Since ${ANCHOR_LABEL[m.anchor.kind].toLowerCase()}` : 'Change';
        const rows: { dot?: string; lead: string; runs: Run[] }[] = m.pct
            ? p.rows.map(r => ({ dot: cols[r.line], lead: r.label, runs: [{ p: priceParts(r.price) }, { p: '  ' + fmtPct(r.pct), fill: pctColor(r.pct), w: 500 }] }))
            : [{ lead: `${p.rows[0].label} price`, runs: [{ p: priceParts(p.rows[0].price) }] }, { lead: sinceLabel, runs: [{ p: fmtPct(p.rows[0].pct), fill: pctColor(p.rows[0].pct), w: 500 }] }];
        const title = data.resolution === 'day' ? `${fmtDay(p.t)}, ${new Date(p.t * 1000).getUTCFullYear()}` : fmtStamp(p.t);
        const rowW = (r: (typeof rows)[number]) => width(r.lead, F(11.5 * k, 'sans', r.dot ? 500 : 400)) + r.runs.reduce((acc, x) => acc + width(typeof x.p === 'string' ? x.p : x.p.map(q => (typeof q === 'string' ? q : q.sub)).join(''), F(11.5 * k, 'num', 500)), 0) + (r.dot ? 52 : 40) * k;
        const w = Math.max(168 * k, ...rows.map(rowW)), ht = (38 + rows.length * 18) * k;
        let tx = hx + 14 * k; if (tx + w > g.x1) tx = hx - 14 * k - w;
        const ty = Math.max(g.y0, Math.min(hy - ht - 12 * k, g.y1 - ht));
        box(tx, ty, w, ht, rx, th.surface, th.border);
        T(tx + 12 * k, ty + 16 * k, title, 12 * k, { w: 600 });
        seg(tx, ty + 30 * k, tx + w, ty + 30 * k, th.border);
        rows.forEach((r, j) => {
            const yy = ty + 45 * k + j * 18 * k;
            if (r.dot) dot(tx + 16 * k, yy, 3.5 * k, r.dot);
            T(tx + (r.dot ? 26 : 12) * k, yy, r.lead, 11.5 * k, { fill: r.dot ? th.text : th.muted, w: r.dot ? 500 : 400 });
            R(tx + w - 12 * k, yy, r.runs, 11.5 * k, { a: 'end', font: 'num' });
        });
    };
    return { ctx, W, H, k, a, b, dark, m, th, A, cols, spec, data, subtitle, seg, box, dot, width, T, R, F, stroke, frame, clip, geo, pts, inY, yAxis, xAxis, compare, fillTo, trades, marks, pills, legend, foot, tooltip, dashFor, hover, u: (k * 2) / 3, lastPrice: data.stats.last, sinceStat: data.stats.since_anchor_pct ?? data.stats.change_pct, sinceLabel: m.anchor ? `Since ${ANCHOR_LABEL[m.anchor.kind].toLowerCase()}` : 'Change' };
}

// ---------- paper: serif headline, one navy line on warm paper, the period after the anchor shaded ----------
const paper = (S: Scene) => {
    const { m, th, A, k, W, H, T, R, spec, seg, box, dot } = S, P = 28 * k, x1 = W - P - 70 * k, y0 = P + 80 * k, yb = H - P - 40 * k, an = m.anchor;
    S.frame();
    box(P, P - 6 * k, 40 * k, 4 * k, 0, A.line);
    T(P, P + 22 * k, spec.title, fit(spec.title, 27 * k, W - 2 * P), { w: 600, font: 'display' });
    T(P, P + 52 * k, S.subtitle, 14 * k, { fill: th.muted });
    if (m.lines.length > 1) S.legend(W - P, P + 52 * k, 12 * k);
    const g = S.geo(P, x1, y0 + 34 * k, yb - 4 * k, 'left', P, W - 2 * P + 6 * k);
    if (an) {
        const ax = Math.max(g.xs(an.t), g.x0);
        if (ax < x1) {
            box(ax, y0, x1 - ax, yb - y0, 0, th.surface);
            T(ax + 8 * k, yb - 12 * k, `AFTER ${ANCHOR_LABEL[an.kind].toUpperCase()}`, 10.5 * k, { w: 600, fill: th.muted, ls: 0.08 });
        }
    }
    S.yAxis(g, { rule: { x2: W - P, dash: [] }, dy: -8 * k, badge: false, avoid: m.lines.map(l => g.ys(l.y[l.y.length - 1]) + 8 * k) });
    seg(P, yb, W - P, yb, th.text, [], 1, 1.25 * k);
    S.xAxis(g);
    S.clip(g, () => {
        S.compare(g, 1);
        S.stroke(S.pts(g, 0, 1), A.line, 2.25 * k, S.dashFor(0, k));
    });
    const lane = y0 + 6 * k;
    for (const p of place(g.xs, W - P, S.marks(true), 14 * k, 1, 10 * k)) {
        const y = g.ys(p.e.v);
        if (!S.inY(g, y)) continue;
        seg(p.x, lane + 8 * k, p.x, y - 5 * k, th.text, [], 1, 0.75 * k);
        dot(p.x, y, 3 * k, p.e.acc ? A.line : th.bg, p.e.acc ? A.line : th.text, 1.25 * k);
        if (p.lane >= 0) T(p.x + (p.flip ? -5 : 5) * k, lane, p.label, 14 * k, { font: 'display', a: p.flip ? 'end' : 'start', italic: true });
    }
    m.lines.forEach((l, i) => {
        const t = last(l.t), y = g.ys(last(l.y)), x = g.xs(t);
        if (t < S.a || t > S.b || !S.inY(g, y)) return;
        dot(x, y, 3.5 * k, S.cols[i]);
        R(x + 8 * k, y, [{ p: m.pct ? fmtPct(last(l.y)) : priceParts(last(l.c)), fill: S.cols[i], w: 600 }], 13 * k);
    });
    S.trades(g);
    S.tooltip(g, 4 * k);
    S.foot(P);
};

// ---------- candle: OHLC candles, a moving average, a volume pane and an OHLC readout ----------
const candle = (S: Scene) => {
    const { m, th, A, k, W, H, T, R, spec, seg, box, ctx, data } = S, P = 22 * k, up = th.pos, dn = th.neg, x0 = P + 4 * k, x1 = W - P - 78 * k;
    const ma = S.dark ? '#60A5FA' : '#2563EB', t = m.lines[0].t, cs = data.series[0].candles;
    const lo = Math.max(0, lowerBound(t, S.a) - 1), hi = Math.min(cs.length, lowerBound(t, S.b) + 1);
    const per = Math.max(1, Math.ceil((hi - lo) / Math.max(1, Math.floor((x1 - x0) / (6 * k))))), lo0 = Math.max(0, lo - per * MA_BARS), start = lo0 - (lo0 % per);
    const bars = barsOf(cs.slice(start, hi), per);   // bars start on a fixed grid, so panning never regroups the candles
    const hasVol = bars.some(b => b.v > 0), y0 = P + 84 * k, y1 = hasVol ? H - P - 112 * k : H - P - 40 * k, vy1 = H - P - 40 * k;
    const g = S.geo(x0, x1, y0, y1, 'right', x1 + 4 * k, W - P - x1 - 4 * k);
    S.frame();
    T(P, P + 14 * k, spec.title, 15 * k, { w: 600 });
    T(W - P, P + 14 * k, S.subtitle, 13 * k, { fill: th.muted, a: 'end' });

    const Y = (v: number) => g.ys(m.val(0, v));
    const shown = bars.filter(b => b.t >= S.a && b.t <= S.b), lastBar = last(shown.length ? shown : bars);
    const rd = S.hover === null ? lastBar : bars[nearest(bars.map(b => b.t), S.hover)], r2 = P + 36 * k;
    let hx = P;
    for (const [l, v] of [['O', rd.o], ['H', rd.h], ['L', rd.l], ['C', rd.c]] as const) {
        const s = fmtPrice(v);
        T(hx, r2, l, 11.5 * k, { fill: th.muted, font: 'num' });
        T(hx + 13 * k, r2, s, 11.5 * k, { fill: rd.c >= rd.o ? up : dn, w: 500, font: 'num' });
        hx += 13 * k + S.width(s, S.F(11.5 * k, 'num', 500)) + 14 * k;
    }
    seg(W - P - 74 * k, r2, W - P - 56 * k, r2, ma, [], 1, 2 * k);
    T(W - P - 50 * k, r2, `MA ${MA_BARS}`, 11.5 * k, { fill: th.muted, font: 'num' });

    S.yAxis(g, { rule: {}, avoid: [Y(lastBar.c)] });
    seg(P, y1 + 9 * k, W - P, y1 + 9 * k, th.border);
    const bw = ((m.dt * per) / (S.b - S.a)) * (x1 - x0) * 0.62, vmax = Math.max(...shown.map(b => b.v), 1e-12);
    const clampY = (y: number) => Math.max(g.y0 - 6 * k, Math.min(g.y1, y));
    S.clip(g, () => {
        for (const isUp of [true, false]) {
            const col = isUp ? up : dn, bs = bars.filter(b => (b.c >= b.o) === isUp), x = (b: (typeof bars)[number]) => g.xs(b.t);
            ctx.strokeStyle = col; ctx.lineWidth = 1.25 * k; ctx.beginPath();
            bs.forEach(b => { ctx.moveTo(x(b), clampY(Y(b.h))); ctx.lineTo(x(b), clampY(Y(b.l))); });
            ctx.stroke();
            ctx.fillStyle = col;
            bs.forEach(b => ctx.fillRect(x(b) - bw / 2, Y(Math.max(b.o, b.c)), bw, Math.max(1.5 * k, Math.abs(Y(b.o) - Y(b.c)))));
        }
        S.compare(g, 1);
        S.stroke(bars.map((b, i) => [g.xs(b.t), Y(bars.slice(Math.max(0, i - MA_BARS + 1), i + 1).reduce((s, c) => s + c.c, 0) / Math.min(i + 1, MA_BARS))]), ma, 1.5 * k);
    });
    if (hasVol) S.clip(g, () => {
        ctx.globalAlpha = 0.45;
        for (const isUp of [true, false]) {
            ctx.fillStyle = isUp ? up : dn;
            bars.filter(b => (b.c >= b.o) === isUp).forEach(b => { const hh = (b.v / vmax) * (vy1 - y1 - 18 * k); ctx.fillRect(g.xs(b.t) - bw / 2, vy1 - hh, bw, hh); });
        }
        ctx.globalAlpha = 1;
    }, true);
    // Called/published level: dashed line across the plot and a badge on the axis
    if (m.anchor) {
        const y = g.ys(m.anchor.v);
        S.clip(g, () => seg(x0, y, x1, y, th.text, [4 * k, 3 * k], 0.45));
        if (S.inY(g, y)) {
            box(g.ax, y - 10 * k, g.aw, 20 * k, 6 * k, th.surface, th.border);
            R(g.ax + g.aw / 2, y, [{ p: m.pct ? fmtPct(m.anchor.v) : fmtAxis(m.anchor.price, g.step / 10), w: 500 }], 10.5 * k, { a: 'middle', font: 'num' });
        }
    }
    S.trades(g);
    const yl = Y(lastBar.c), tag = m.pct ? fmtPct(last(m.lines[0].y)) : fmtPrice(lastBar.c);
    if (S.inY(g, yl)) {
        box(x1 + 4 * k, yl - 10 * k, W - P - x1 - 4 * k, 20 * k, 4 * k, lastBar.c >= lastBar.o ? up : dn);
        T(x1 + 9 * k, yl, tag, 10.5 * k, { w: 500, font: 'num', fill: '#FFFFFF' });
    }
    S.pills(g, P + 48 * k);
    S.xAxis(g, { font: 'num', y: vy1 });
    S.tooltip(g, 6 * k);
    S.foot(P);
};

// ---------- hatch: black and grey only; meaning from dashes, hatching and numbered footnotes ----------
const hatch = (S: Scene) => {
    const { m, th, k, W, H, T, spec, seg, box, dot, ctx, dark } = S, P = 28 * k, x0 = P + 56 * k, x1 = W - P - 6 * k, y0 = P + 66 * k, y1 = H - P - 84 * k, an = m.anchor;
    S.frame();
    T(P, P + 8 * k, 'Figure 1', 15 * k, { w: 700, font: 'display' });
    const fw = S.width('Figure 1', S.F(15 * k, 'display', 700));
    T(P + fw + 10 * k, P + 8 * k, spec.title, fit(spec.title, 15 * k, W - 2 * P - 90 * k), { font: 'display' });
    seg(P, P + 24 * k, W - P, P + 24 * k, th.text, [], 1, 0.75 * k);

    const hatchFill = () => {
        const c = document.createElement('canvas'), s = Math.max(2, Math.round(6 * k)), x = (c.width = c.height = s) && c.getContext('2d');
        if (!x) return th.bg;
        x.fillStyle = th.bg; x.fillRect(0, 0, s, s);
        x.strokeStyle = dark ? '#555555' : '#A8A8A8'; x.lineWidth = 1.2 * k; x.beginPath(); x.moveTo(0, 0); x.lineTo(0, s); x.stroke();
        const p = ctx.createPattern(c, 'repeat');
        p?.setTransform(new DOMMatrix().rotate(45));
        return p ?? th.bg;
    };
    const hf = hatchFill();
    let lx = P;
    const ly = P + 44 * k, key = (label: string, sample: () => void) => { sample(); T(lx + 28 * k, ly, label, 12 * k); lx += 28 * k + S.width(label, S.F(12 * k, 'sans')) + 20 * k; };
    m.lines.forEach((l, i) => key(l.label, () => seg(lx, ly, lx + 22 * k, ly, S.cols[i], S.dashFor(i, k * 1.6), 1, (i ? 1.5 : 1.75) * k)));
    if (m.lines.length === 1) key('Moving average', () => seg(lx, ly, lx + 22 * k, ly, S.cols[1], [5 * k, 3 * k], 1, 1.5 * k));
    if (an) key(`After ${ANCHOR_LABEL[an.kind].toLowerCase()}`, () => { box(lx, ly - 6 * k, 16 * k, 12 * k, 0, th.bg); ctx.fillStyle = hf; ctx.fillRect(lx, ly - 6 * k, 16 * k, 12 * k); ctx.strokeStyle = th.muted; ctx.lineWidth = 0.75 * k; ctx.strokeRect(lx, ly - 6 * k, 16 * k, 12 * k); });

    const g = S.geo(x0, x1, y0 + 30 * k, y1 - 4 * k, 'left', P, x0 - P - 2 * k);
    if (an) {
        const ax = Math.max(g.xs(an.t), x0);
        if (ax < x1) { ctx.fillStyle = hf; ctx.fillRect(ax, y0, x1 - ax, y1 - y0); }
    }
    S.yAxis(g, { rule: { dash: [] }, badge: false });
    seg(x0, y1, x1, y1, th.text);
    S.xAxis(g);
    S.clip(g, () => {
        S.compare(g, 1);
        const main = S.pts(g, 0, 1);
        if (m.lines.length === 1) {
            const w = Math.max(1, Math.round(main.length * 0.04));
            S.stroke(movAvg(main.map(p => p[1]), w).map((y, i) => [main[i][0], y]), S.cols[1], 1.5 * k, [5 * k, 3 * k]);
        }
        S.stroke(main, th.bg, 5 * k);
        S.stroke(main, th.text, 1.75 * k, S.dashFor(0, k));
    });

    let prev: { x: number; cy: number } | undefined, nx = P;
    const ny = y1 + 40 * k;
    S.marks(true).filter(e => S.inY(g, g.ys(e.v))).forEach((e, j) => {
        const x = g.xs(e.t), y = g.ys(e.v);
        let cy = Math.max(y - 24 * k, y0 + 9 * k);
        if (prev && Math.abs(prev.x - x) < 20 * k && Math.abs(prev.cy - cy) < 20 * k) cy = prev.cy - 20 * k;
        prev = { x, cy };
        seg(x, cy + 9 * k, x, y - 3 * k, th.text, [], 1, 0.9 * k);
        dot(x, y, 2.5 * k, th.text);
        dot(x, cy, 9 * k, th.bg, th.text, 1.25 * k);
        T(x, cy, String(j + 1), 12 * k, { w: 700, font: 'display', a: 'middle' });
        const note = e.acc ? `${e.label}.` : `${e.label}, ${fmtDay(e.t)}.`, w = 22 * k + S.width(note, S.F(13 * k, 'display'));
        if (nx + w > W - P) return;
        dot(nx + 8 * k, ny, 8 * k, th.bg, th.text);
        T(nx + 8 * k, ny, String(j + 1), 11 * k, { w: 700, font: 'display', a: 'middle' });
        T(nx + 22 * k, ny, note, 13 * k, { font: 'display' });
        nx += w + 18 * k;
    });
    S.trades(g);
    S.tooltip(g, 0);
    S.foot(P);
};

// ---------- margin: drawdown and recovery shaded in two tones against their reference levels, explained in a margin column ----------
const margin = (S: Scene) => {
    const { m, th, k, W, H, T, spec, seg, dot } = S, t = MARGIN[+S.dark], P = 28 * k, mw = 196 * k, x1 = W - P - mw, y0 = P + 58 * k, y1 = H - P - 34 * k, L = m.lines[0];
    S.frame();
    T(P, P + 8 * k, spec.title, fit(spec.title, 20 * k, W - 2 * P), { w: 700, font: 'display' });
    T(P, P + 34 * k, S.subtitle, 12.5 * k, { fill: th.muted });
    const g = S.geo(P, x1, y0 + 68 * k, y1 - 6 * k, 'right', P - 6 * k, 0), dd = drawdown(L.c);
    S.yAxis(g, { rule: { dash: [] }, dy: -8 * k, badge: false });
    seg(P, y1, x1, y1, th.text);
    S.xAxis(g);
    const D = dd && { pk: dd.peak, tr: dd.trough, xp: g.xs(L.t[dd.peak]), xt: g.xs(L.t[dd.trough]), yp: g.ys(L.y[dd.peak]), yt: g.ys(L.y[dd.trough]) };
    S.clip(g, () => {
        S.compare(g, 1);
        if (D) {
            S.fillTo(S.pts(g, 0, 1, L.t[D.pk], L.t[D.tr]), D.yp, t.a, 0.16);
            S.fillTo(S.pts(g, 0, 1, L.t[D.tr], last(L.t)), D.yt, t.b, 0.14);
            seg(D.xp, D.yp, D.xt + 30 * k, D.yp, t.a, [2 * k, 3 * k], 1, 1.25 * k);
            seg(D.xt - 10 * k, D.yt, x1, D.yt, t.b, [2 * k, 3 * k], 1, 1.25 * k);
        }
        S.stroke(S.pts(g, 0, 1), th.text, 2 * k, S.dashFor(0, k));
    });
    if (D && S.inY(g, D.yp) && S.inY(g, D.yt)) {
        const { pk, tr, xp, xt, yp, yt } = D, ri = Math.round(tr + (L.t.length - 1 - tr) * 0.62), yr = g.ys(L.y[ri]);
        const lx = Math.min(g.x1 - 50 * k, Math.max(g.x0 + 50 * k, (xp + xt) / 2)), rx = Math.min(g.x1 - 45 * k, Math.max(g.x0 + 45 * k, g.xs(L.t[ri])));
        const ry = yt - yr > 44 * k ? (yt + yr) / 2 : yr - 44 * k;   // a thin band puts the label above the line
        T(lx, yp - 34 * k, fmtPct((L.c[tr] / L.c[pk] - 1) * 100), 20 * k, { w: 700, fill: t.a, a: 'middle', font: 'display' });
        T(lx, yp - 15 * k, 'drawdown', 11.5 * k, { fill: t.a, a: 'middle' });
        T(rx, ry - 8 * k, fmtPct((last(L.c) / L.c[tr] - 1) * 100), 20 * k, { w: 700, fill: t.b, a: 'middle', font: 'display' });
        T(rx, ry + 12 * k, 'recovery', 11.5 * k, { fill: t.b, a: 'middle' });
        if (xp >= g.x0 && xp <= g.x1) dot(xp, yp, 4 * k, t.a);
        if (xt >= g.x0 && xt <= g.x1) dot(xt, yt, 4 * k, th.text);
    }
    const xe = g.xs(last(L.t));
    if (xe <= g.x1 + 1 && S.inY(g, g.ys(last(L.y)))) dot(xe, g.ys(last(L.y)), 4 * k, t.b);
    S.pills(g, y0);
    S.trades(g);
    const mx = x1 + 24 * k, note = (title: string, color: string, body: string, y: number) => {
        T(mx, y, title, 15 * k, { w: 700, fill: color, font: 'display' });
        wrap(body, Math.floor((mw - 30 * k) / (6 * k))).forEach((line, i) => T(mx, y + (22 + i * 18) * k, line, 12 * k));
    };
    seg(mx - 12 * k, y0, mx - 12 * k, y1, th.grid);
    if (dd) {
        note('Drawdown', t.a, 'Fall from the high to the low, as a share of the high.', y0 + 8 * k);
        note('Recovery', t.b, 'Rise from the low to the latest price, as a share of the low.', y0 + 110 * k);
    } else note('No drawdown', t.a, 'The price never fell back from a high in this range.', y0 + 8 * k);
    S.tooltip(g, 4 * k);
    S.foot(P);
};

// ---------- lime: the percentage is the picture; the chart is a full-bleed band along the bottom ----------
const lime = (S: Scene) => {
    const { m, th, A, W, H, T, R, spec, seg, box, dot, u } = S, P = 50 * u, a = m.anchor, x1 = W - 60 * u, ybot = H - 90 * u;
    S.frame();
    const names = m.lines.map(l => l.label).join(' vs ');
    T(P, 72 * u, names, fit(names, 34 * u, W * 0.5), { w: 800 });
    T(W - P, 72 * u, a ? `${S.sinceLabel.toUpperCase()} ${fmtDay(a.t).toUpperCase()}` : S.subtitle.toUpperCase(), 22 * u, { w: 700, fill: th.muted, a: 'end', ls: 0.08 });
    T(P, H * 0.31, fmtPct(S.sinceStat), 220 * u, { w: 900, font: 'display', fill: A.line, ls: -0.02, stretch: 'extra-condensed' });
    R(P + 6 * u, H * 0.47, [{ p: priceParts(S.lastPrice), w: 500 }], 38 * u, { font: 'num' });

    const g = S.geo(0, x1, H * 0.58, ybot, 'right', x1, 0), main = S.pts(g, 0, 1), at = a && { x: g.xs(a.t), y: g.ys(a.v) };
    S.clip(g, () => S.fillTo(main, H, th.surface), true);
    S.clip(g, () => {
        S.compare(g, 1, 4 * u);
        S.stroke(main, A.line, 7 * u, S.dashFor(0, u));
        if (at) seg(at.x, at.y + 14 * u, at.x, ybot, th.text, [6 * u, 6 * u], 0.6, 2 * u);
    });
    if (a && at && at.x >= g.x0 && at.x <= g.x1 && S.inY(g, at.y)) {
        const { x: px, y: py } = at;
        const label = ANCHOR_LABEL[a.kind].toUpperCase(), w = S.width(label, S.F(20 * u, 'sans', 800)) + 40 * u;
        box(px - w / 2, py - 74 * u, w, 40 * u, 20 * u, th.text);
        T(px, py - 54 * u, label, 20 * u, { w: 800, fill: th.bg, a: 'middle', ls: 0.06 });
        dot(px, py, 8 * u, th.text, th.bg, 3 * u);
    }
    const ye = g.ys(last(m.lines[0].y)), xe = g.xs(last(m.lines[0].t));
    if (xe <= x1 + 1 && S.inY(g, ye)) dot(xe, ye, 11 * u, A.line, th.bg, 4 * u);
    S.pills(g, H * 0.52, false);
    S.trades(g);
    S.tooltip(g, 12 * S.k, false);
    S.foot(34 * u);
};

// ---------- cobalt: cobalt field, one white line, tilted sticker labels ----------
const cobalt = (S: Scene) => {
    const { m, th, A, W, H, T, spec, seg, box, dot, ctx, u } = S, t = COBALT[+S.dark], P = 60 * u, x1 = W - 190 * u, g = S.geo(P, x1, 190 * u, H - 104 * u, 'right', x1, 0);
    S.frame();
    T(P, 84 * u, spec.title, fit(spec.title, 50 * u, W - 2 * P - (m.lines.length > 1 ? 220 * u : 0)), { w: 800, font: 'display', ls: -0.02 });
    if (m.lines.length > 1) S.legend(W - P, 84 * u, 18 * u);
    const main = S.pts(g, 0, 1);
    S.clip(g, () => {
        S.fillTo(main, g.y1, th.surface);
        S.compare(g, 1, 3.5 * u);
        S.stroke(main, A.line, 6 * u, S.dashFor(0, u));
    });
    seg(P, g.y1, x1, g.y1, th.grid, [], 1, 2 * u);
    S.xAxis(g);

    const taken: number[][] = [], hh = 48 * u;
    for (const e of S.marks(true)) {
        const x = g.xs(e.t), y = g.ys(e.v), w = S.width(e.label, S.F(24 * u, 'sans', 700)) + 34 * u, sx = Math.max(P, Math.min(x + 24 * u - w, x1 - w));
        if (!S.inY(g, y)) continue;
        let sy = y - 96 * u;
        while (taken.some(([l, r, top]) => sx < r && sx + w > l && Math.abs(sy - top) < hh + 8 * u) && sy > g.y0 - 60 * u) sy -= hh + 8 * u;
        taken.push([sx, sx + w, sy]);
        const color = e.acc ? '#FFFFFF' : YELLOW;
        seg(x, y - 10 * u, x, sy + hh, BLACK, [], 1, 3 * u);
        ctx.save();
        ctx.translate(sx + w / 2, sy + hh / 2); ctx.rotate((-4 * Math.PI) / 180); ctx.translate(-(sx + w / 2), -(sy + hh / 2));
        box(sx, sy, w, hh, 12 * u, color, BLACK, 3 * u);
        T(sx + w / 2, sy + hh / 2, e.label, 24 * u, { w: 700, fill: BLACK, a: 'middle' });
        ctx.restore();
        dot(x, y, 9 * u, color, BLACK, 3 * u);
    }
    const ye = g.ys(last(m.lines[0].y)), xe = g.xs(last(m.lines[0].t)), pct = fmtPct(S.sinceStat), hot = S.dark ? YELLOW : t.line;
    if (xe <= x1 + 1 && S.inY(g, ye)) {
        dot(xe, ye, 12 * u, hot, S.dark ? BLACK : t.bg, 3 * u);
        T(xe + 20 * u, ye, pct, fit(pct, 44 * u, W - x1 - 30 * u), { w: 800, font: 'display', fill: hot });
    }
    S.trades(g);
    S.tooltip(g, 12 * S.k);
    S.foot(26 * u);
};

// Plot x range, and plot top, bottom and time-axis start (candle's bottom moves up with a volume pane), in px
const STYLE: Record<string, { x: (W: number, k: number) => [number, number]; y: (H: number, k: number, vol: boolean) => [number, number, number]; paint: (S: Scene) => void }> = {
    paper: { x: (W, k) => [28 * k, W - 98 * k], y: (H, k) => [142 * k, H - 72 * k, H - 68 * k], paint: paper },
    candle: { x: (W, k) => [26 * k, W - 100 * k], y: (H, k, vol) => [106 * k, H - (vol ? 134 : 62) * k, H - 62 * k], paint: candle },
    hatch: { x: (W, k) => [84 * k, W - 34 * k], y: (H, k) => [124 * k, H - 116 * k, H - 112 * k], paint: hatch },
    margin: { x: (W, k) => [28 * k, W - 224 * k], y: (H, k) => [154 * k, H - 68 * k, H - 62 * k], paint: margin },
    lime: { x: (W, k) => [0, W - 40 * k], y: H => [H * 0.58, H - 60 * (2 / 3) * 1, H - 60 * (2 / 3) * 1], paint: lime },
    cobalt: { x: (W, k) => [(40 * k), W - (380 / 3) * k], y: (H, k) => [(380 / 3) * k, H - (208 / 3) * k, H - (208 / 3) * k], paint: cobalt },
};

export default function StyleCanvas({ spec, data, wordmark = false, hoverT, onPlotClick, fill = false }: {
    spec: ChartSpec; data: ChartData; wordmark?: boolean;
    /** Static hover (unix seconds), shown until the pointer moves over the plot. */
    hoverT?: number;
    onPlotClick?: (t: number) => void;
    /** Fill the parent (iframe embed) instead of a 2:1 box. */
    fill?: boolean;
}) {
    const m = useMemo(() => buildModel(spec, data), [spec, data]);
    const style = STYLE[spec.variant] ?? STYLE.paper;
    const yr = useRef({ lo: 0, hi: 1, ready: false });
    const hasVol = data.series[0].candles.some(c => c[5] > 0);
    const draw = (f: Frame) => {
        const plot = plotRef.current;
        if (!plot) return false;
        const cs = getComputedStyle(plot), y = yr.current;
        const [lo, hi] = domainOf(m, i => { const t = m.lines[i].t; return [Math.max(0, lowerBound(t, f.a) - 1), Math.min(t.length - 1, lowerBound(t, f.b))]; }, 0.06, false);
        if (!y.ready) Object.assign(y, { lo, hi, ready: true });
        const e = 1 - Math.exp(-Y_EASE * f.dt), eps = (hi - lo) * 1e-3;   // the y range glides to fit the visible window
        y.lo += (lo - y.lo) * e; y.hi += (hi - y.hi) * e;
        const settling = Math.abs(lo - y.lo) > eps || Math.abs(hi - y.hi) > eps;
        if (!settling) { y.lo = lo; y.hi = hi; }
        const hover = f.dragging ? null : f.ptr !== null ? f.at(f.ptr) : hoverT ?? null;
        const [ylo, yhi] = fitY(y.lo, y.hi, f.y);   // manual y scale/scroll on top of the eased auto range
        style.paint(makeScene(f, { m, spec, data, wordmark, css: n => cs.getPropertyValue(n).trim(), hover, lo: ylo, hi: yhi }));
        return settling;
    };
    const { plotRef, canvasRef, bind } = useCanvasView({ m, u0: 0, plotX: W => style.x(W, W / 800), plotY: (H, W) => style.y(H, W / 800, hasVol), onClick: onPlotClick, draw });
    useEffect(() => { yr.current.ready = false; }, [m]);

    return (
        <div ref={plotRef} className="relative w-full" style={fill ? { height: '100%' } : { aspectRatio: '2 / 1' }}>
            <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full cursor-crosshair touch-none" {...bind} />
        </div>
    );
}
