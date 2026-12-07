// The three chart styles ("hairline", "heat", "report") as pure SVG: (spec, data, size, hover?) -> SVG.
// The same functions draw the browser preview and, via renderToStaticMarkup + resvg, the PNG cards.
// Every style supports every feature; they only differ in how the lines, header and side content look.
import React from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import {
    ANCHOR_LABEL, RES_LABEL, buildModel, domainOf, fmtAxis, fmtVolume, volumeLabel, fmtDay, fmtPct, fmtPctTick, fmtSignedUsd, fmtSpan, fmtStamp,
    lowerBound, mix, nearest, nice, onColor, paletteOf, accOf, partsText, priceParts, probe, seriesColors, splitPrice, thin, timeTicks, clusterTrades,
    type Palette, type Part,
} from './model';
import { tw, type Mark } from './layout';

const h = React.createElement;
type El = React.ReactElement;

export type Size = {
    W: number; H: number; k: number;
    /** Full-bleed (no rounded border), used for social cards and square icons. */
    card?: boolean;
    /** Draw the plotline wordmark in the footer (free plan). */
    wordmark?: boolean;
    /** Output for resvg: literal font names and fixed width/height instead of CSS variables and 100% width. */
    static?: boolean;
    /** Prefix for SVG gradient ids so several charts can share one page. */
    id?: string;
};
export const EMBED: Size = { W: 800, H: 400, k: 1 };
export const CARD: Size = { W: 1200, H: 630, k: 1.55, card: true };
export const ICON: Size = { W: 600, H: 600, k: 1, card: true };

/** Plot geometry so an interactive wrapper can map the pointer x to a time. */
/** `at` maps a viewBox x to a time for layouts that are not one linear time axis (null = outside the plot). */
export type Geom = { x0: number; x1: number; t0: number; t1: number; at?: (vx: number) => number | null };
export type Direction = (spec: ChartSpec, data: ChartData, size: Size, hover?: number | null) => { svg: (p?: React.SVGProps<SVGSVGElement>) => El; geom: Geom };

/** Font roles: `sans` body, `num` numerals and axis labels, `display` headlines. */
export type Fonts = { sans: string; num: string; display: string };
export type FontRole = keyof Fonts;
/** Per-style overrides of the shared palette, fonts, accent and series colours. */
export type Look = { th?: Partial<Palette>; dark?: boolean; accent?: string; cols?: string[]; fonts?: Partial<Fonts>; tabular?: false };
type TextOpts = { w?: number; fill?: string; a?: string; ls?: string; font?: FontRole; style?: React.CSSProperties };
type Run = { p: Part[] | string; fill?: string; w?: number };
export type Geo = { x0: number; x1: number; y0: number; y1: number; lo: number; hi: number; ta: number; tb: number; xs: (t: number) => number; ys: (v: number) => number; side: 'left' | 'right'; ax: number; aw: number; step: number };

export const tri = (cx: number, cy: number, s: number, up: boolean) => { const t = s * 0.87; return up ? `M${cx},${cy - t * 0.6}L${cx + s / 2},${cy + t * 0.4}L${cx - s / 2},${cy + t * 0.4}Z` : `M${cx},${cy + t * 0.6}L${cx + s / 2},${cy - t * 0.4}L${cx - s / 2},${cy - t * 0.4}Z`; };
export const f1 = (n: number) => n.toFixed(1);
export const poly = (p: number[][]) => p.map((q, j) => (j ? 'L' : 'M') + f1(q[0]) + ',' + f1(q[1])).join('');
// Catmull-Rom → cubic Bézier
export const smoothD = (pts: number[][]) => {
    let d = `M${f1(pts[0][0])},${f1(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        d += `C${f1(c1[0])},${f1(c1[1])} ${f1(c2[0])},${f1(c2[1])} ${f1(p2[0])},${f1(p2[1])}`;
    }
    return d;
};

// ---------- scene: drawing kit + the overlays every style shares ----------
export function scene(spec: ChartSpec, data: ChartData, size: Size, look: Look = {}) {
    const m = buildModel(spec, data), dark = look.dark ?? spec.theme.mode === 'dark', th = { ...paletteOf(dark), ...look.th };
    const A = accOf(look.accent ?? spec.theme.series?.[0]?.color ?? spec.theme.accent, th.bg, dark);
    const cols = look.cols ?? seriesColors(th, A.line).map((c, i) => {
        const custom = spec.theme.series?.[i]?.color;
        return custom ? accOf(custom, th.bg, dark).line : c;
    });
    const dashFor = (i: number, k: number) => {
        const line = spec.theme.series?.[i]?.line;
        if (line === 'solid') return undefined;
        if (line === 'dotted') return `${1.5 * k} ${5 * k}`;
        return i === 2 ? `${1.5 * k} ${5 * k}` : i ? `${3 * k} ${3.5 * k}` : undefined;
    };
    const { W, H, k, card } = size, uid = size.id ?? 'c';
    const sans = size.static ? "'Geist', sans-serif" : "var(--font-geist-sans), 'Geist', sans-serif";
    const fonts: Fonts = { sans, num: size.static ? "'Geist Mono', monospace" : "var(--font-geist-mono), 'Geist Mono', monospace", display: sans, ...look.fonts };
    const E: El[] = [];
    let K = 0;
    const add = (t: string, p: Record<string, unknown>, ...ch: React.ReactNode[]) => { E.push(h(t, { key: K++, ...p }, ...ch)); };
    const textProps = (x: number, y: number, fs: number, o: TextOpts) => ({
        x, y, fontSize: fs, fontWeight: o.w || 400, fill: o.fill ?? th.text, textAnchor: o.a || 'start', dominantBaseline: 'central', letterSpacing: o.ls,
        style: o.font || o.style ? { ...(o.font && { fontFamily: fonts[o.font] }), ...o.style } : undefined,
    });
    const T = (x: number, y: number, s: string, fs: number, o: TextOpts = {}) => add('text', textProps(x, y, fs, o), s);
    // Text made of differently coloured runs, with subscript parts for sub-cent prices (0.0₄101)
    const rich = (x: number, y: number, runs: Run[], fs: number, o: TextOpts = {}) => {
        let down = false;
        const kids = runs.map(r => {
            const inner: React.ReactNode[] = [];
            // resvg mispositions shifted tspans, but Geist ships real subscript digits, so flatten to text there
            if (size.static) inner.push(typeof r.p === 'string' ? r.p : partsText(r.p));
            else for (const p of typeof r.p === 'string' ? [r.p] : r.p) {
                if (typeof p === 'string') { inner.push(down ? h('tspan', { dy: -fs * 0.28 }, p) : p); down = false; }
                else { inner.push(h('tspan', { fontSize: fs * 0.72, dy: fs * 0.28 }, p.sub)); down = true; }
            }
            return h('tspan', { fill: r.fill, fontWeight: r.w }, ...inner);
        });
        add('text', textProps(x, y, fs, o), ...kids);
    };
    const bigW = (v: number, fs: number) => tw(partsText(priceParts(v)), fs, 0.55);
    // Big price with the less important digits dimmed
    const big = (x: number, y: number, v: number, fs: number, o: TextOpts = {}) => {
        const s = splitPrice(v);
        rich(x, y, [{ p: s.head, fill: s.dimHead ? th.dim : th.text }, { p: s.tail, fill: s.dimHead ? th.text : th.dim }], fs, { w: o.w || 500, ls: '-0.02em', font: o.font });
    };
    const word = (xr: number, y: number, fs: number) => {
        const t = 'plotline', w = tw(t, fs, 0.56), mx = xr - w - fs * 1.5;
        T(xr, y, t, fs, { w: 600, a: 'end' });
        add('path', { d: `M${mx},${y + fs * 0.35}L${mx + fs * 0.4},${y - fs * 0.05}L${mx + fs * 0.7},${y + fs * 0.15}L${mx + fs * 1.1},${y - fs * 0.4}`, fill: 'none', stroke: A.line, strokeWidth: Math.max(1.5, fs * 0.14), strokeLinecap: 'round', strokeLinejoin: 'round' });
    };
    const frame = () => add('rect', { x: 0.5, y: 0.5, width: W - 1, height: H - 1, rx: card ? 0 : 16, fill: th.bg, stroke: card ? 'none' : th.border });
    /** Footer row: attribution left from `P`, wordmark right (free plan), wallet summary between. `o` places it inside a smaller box; a narrow box wraps the summary to its own row above. */
    const foot = (P: number, o: { x1?: number; y?: number } = {}) => {
        const y = o.y ?? H - P - 4 * k, xr = o.x1 ?? W - P, w = m.wallet;
        T(P, y, 'Data by CoinGecko API', 10.5 * k, { fill: th.muted });
        if (size.wordmark) word(xr, y, 11.5 * k);
        if (w) { // wallet summary, centred between the attribution and the wordmark; trade counts only when there is room
            const sep = { p: ' · ', fill: th.muted }, pnl = (label: string, v: number): Run[] => [{ p: `${label} `, fill: th.muted }, { p: fmtSignedUsd(v), fill: v >= 0 ? th.pos : th.neg, w: 500 }];
            rich((P + xr) / 2, xr - P < 440 * k ? y - 18 * k : y, [...(xr - P >= 700 ? [{ p: `${w.buys} buys`, fill: th.pos, w: 500 }, { p: ' ', fill: th.muted }, { p: `${w.sells} sells`, fill: th.neg, w: 500 }, sep] : []), ...pnl('Realized', w.realized), sep, ...pnl('Unrealized', w.unrealized)], 10.5 * k, { a: 'middle' });
        }
    };
    const svg = (p: React.SVGProps<SVGSVGElement> = {}) => h('svg', {
        viewBox: `0 0 ${W} ${H}`, xmlns: 'http://www.w3.org/2000/svg', ...(size.static ? { width: W, height: H } : {}), ...p,
        style: { display: 'block', ...(size.static ? {} : { width: '100%', height: 'auto' }), fontFamily: fonts.sans, fontFeatureSettings: look.tabular === false ? undefined : '"tnum" 1', fontVariantNumeric: look.tabular === false ? undefined : 'tabular-nums', ...p.style },
    }, ...E);

    const lastPrice = data.stats.last;
    const sinceStat = data.stats.since_anchor_pct ?? data.stats.change_pct;
    const sinceLabel = m.anchor ? `Since ${ANCHOR_LABEL[m.anchor.kind].toLowerCase()}` : 'Change';
    const pctColor = (p: number) => p >= 0 ? th.pos : th.neg;
    const subtitle = `${fmtSpan(m.t0, m.t1)} · ${RES_LABEL[data.resolution]}`;

    /** Plot box. `[ta, tb]` limits it to a time window (default: the whole range); the y scale always covers every line. */
    const geo = (x0: number, x1: number, y0: number, y1: number, side: Geo['side'], ax: number, aw: number, [ta, tb] = [m.t0, m.t1]): Geo => {
        const [lo, hi] = domainOf(m, i => [0, m.lines[i].t.length - 1]);
        return { x0, x1, y0, y1, lo, hi, ta, tb, side, ax, aw, step: 1, xs: t => x0 + (t - ta) / (tb - ta) * (x1 - x0), ys: v => y1 - (v - lo) / (hi - lo) * (y1 - y0) };
    };
    const pts = (g: Geo, i: number, max: number) => {
        const { t, y } = m.lines[i], a = Math.max(0, lowerBound(t, g.ta) - 1), b = Math.min(t.length - 1, lowerBound(t, g.tb));
        return thin(b - a + 1, max).map(j => [g.xs(t[a + j]), g.ys(y[a + j])]);
    };
    const maxPts = (g: Geo, perPx: number) => Math.max(8, Math.floor((g.x1 - g.x0) * perPx));

    const axisLabel = (g: Geo, v: number, y: number, fs: number, o: TextOpts = {}) => {
        const x = g.side === 'right' ? g.ax + 6 * k : g.ax + g.aw - 6 * k;
        const oo: TextOpts = { ...o, a: g.side === 'right' ? 'start' : 'end', font: 'num' };
        if (m.pct) T(x, y, fmtPctTick(v), fs, oo); else rich(x, y, [{ p: fmtAxis(v, g.step), fill: o.fill }], fs, oo);
    };
    /** Ticks on the value axis. `rule` also draws a gridline per tick (to `x2`, dashed unless `dash` is ''); `dy` lifts labels off the line; `badge: false` keeps the tick the anchor badge would hide; ticks within 14px of an `avoid` y are left out (end-of-line labels). */
    const yAxis = (g: Geo, o: { rule?: { x2?: number; dash?: string }; dy?: number; badge?: boolean; avoid?: number[] } = {}) => {
        const nt = nice(g.lo, g.hi, 4);
        g.step = nt.step;
        nt.t.forEach(t => {
            const y = g.ys(t);
            if (y < g.y0 - 2 || y > g.y1 + 2) return;
            const clash = o.badge !== false && m.anchor && Math.abs(y - g.ys(m.anchor.v)) < 12 * k; // the anchor badge sits on this axis
            if (o.rule) add('line', { x1: g.x0, x2: o.rule.x2 ?? g.x1, y1: y, y2: y, stroke: th.grid, strokeWidth: 1, strokeDasharray: (o.rule.dash ?? `${2 * k} ${4 * k}`) || undefined });
            if (!clash && !o.avoid?.some(a => Math.abs(a - y) < 14 * k)) axisLabel(g, t, y + (o.dy ?? 0), 11 * k, { fill: th.muted });
        });
        if (m.pct && !o.rule) add('line', { x1: g.x0, x2: g.x1, y1: g.ys(0), y2: g.ys(0), stroke: th.grid, strokeWidth: 1, strokeDasharray: `${2 * k} ${3 * k}` });
    };
    const xAxis = (g: Geo, o: { font?: FontRole; grid?: boolean } = {}) => {
        timeTicks(m.t0, m.t1, Math.max(2, Math.floor((g.x1 - g.x0) / (72 * k)))).forEach(tk => {
            const x = g.xs(tk.t);
            if (x < g.x0 + 18 * k || x > g.x1 - 18 * k) return;
            if (o.grid) add('line', { x1: x, x2: x, y1: g.y0, y2: g.y1, stroke: th.grid, strokeWidth: 1, strokeDasharray: `${3 * k} ${3 * k}` });
            T(x, g.y1 + 16 * k, o.grid ? tk.label.toUpperCase() : tk.label, (o.grid ? 10.5 : 11) * k, { fill: th.muted, a: 'middle', font: o.font });
        });
    };
    const compare = (g: Geo, perPx: number, smooth: boolean, w = 1.75 * k) => {
        for (let i = m.lines.length - 1; i >= 1; i--) {
            const p = pts(g, i, maxPts(g, perPx));
            add('path', { d: smooth ? smoothD(p) : poly(p), fill: 'none', stroke: cols[i], strokeWidth: w, strokeDasharray: dashFor(i, k), strokeLinecap: 'round', strokeLinejoin: 'round' });
        }
    };

    // Called/published reference. `anchorLine` goes under the data lines, `anchorTag` (dot + "Called at $x · date" stamp) over them.
    const ref = (fallback: boolean) => {
        const a = m.anchor, v = a?.v ?? (fallback ? m.lines[0].y[0] : undefined);
        return v === undefined ? undefined : { a, v, price: a?.price ?? m.lines[0].c[0] };
    };
    const anchorLine = (g: Geo, fallback = false) => {
        const r = ref(fallback);
        if (!r) return;
        const y = g.ys(r.v);
        add('line', { x1: g.x0, x2: g.x1, y1: y, y2: y, stroke: th.text, strokeOpacity: 0.45, strokeWidth: 1, strokeDasharray: `${4 * k} ${3 * k}` });
        add('rect', { x: g.ax, y: y - 10 * k, width: g.aw, height: 20 * k, rx: 6 * k, fill: th.surface, stroke: th.border });
        if (m.pct) T(g.ax + g.aw / 2, y, fmtPct(r.v), 10.5 * k, { w: 500, a: 'middle', font: 'num' });
        else rich(g.ax + g.aw / 2, y, [{ p: fmtAxis(r.price, g.step / 10) }], 10.5 * k, { w: 500, a: 'middle', font: 'num' });
    };
    const anchorTag = (g: Geo, fallback = false) => {
        const r = ref(fallback);
        if (!r) return;
        const y = g.ys(r.v), a = r.a;
        const since = a ? data.stats.since_anchor_pct : null, sinceTxt = since == null ? '' : ` · ${fmtPct(since)} since ${ANCHOR_LABEL[a!.kind].toLowerCase()}`;
        const runs: Run[] = a
            ? [{ p: `${ANCHOR_LABEL[a.kind]} at `, fill: th.muted }, { p: priceParts(a.price), w: 500 }, { p: ` · ${fmtStamp(a.t)}`, fill: th.muted }, ...(since == null ? [] : [{ p: sinceTxt, fill: pctColor(since), w: 500 }])]
            : [{ p: 'Range start', fill: th.muted }];
        const w = tw(a ? `${ANCHOR_LABEL[a.kind]} at ${partsText(priceParts(a.price))} · ${fmtStamp(a.t)}${sinceTxt}` : 'Range start', 10.5 * k, 0.56) + 16 * k;
        const cy = y > g.y1 - 34 * k ? y - 17 * k : y + 17 * k;
        add('rect', { x: g.x0 + 6 * k, y: cy - 10 * k, width: w, height: 20 * k, rx: 6 * k, fill: th.bg, fillOpacity: 0.92, stroke: th.border });
        rich(g.x0 + 14 * k, cy, runs, 10.5 * k);
        if (a) add('circle', { cx: g.xs(a.t), cy: y, r: 4 * k, fill: th.bg, stroke: th.text, strokeWidth: 1.5 * k });
    };

    // Wallet overlay: average buy line, buys as up-triangles under the line, sells as down-triangles above it
    const trades = (g: Geo) => {
        if (m.avgBuy) {
            const y = g.ys(m.avgBuy.v);
            add('line', { x1: g.x0, x2: g.x1, y1: y, y2: y, stroke: A.line, strokeWidth: 1.25 * k, strokeDasharray: `${1.5 * k} ${3 * k}`, strokeLinecap: 'round' });
            rich(g.x1 - 8 * k, y < g.y0 + 16 * k ? y + 12 * k : y - 12 * k, [{ p: 'Avg buy ', fill: th.muted }, { p: priceParts(m.avgBuy.price), w: 500 }], 10.5 * k, { a: 'end' });
        }
        const marks = clusterTrades(m, g.xs, 10 * k);
        for (const kind of ['buy', 'sell'] as const) {
            const d = marks.filter(t => t.kind === kind).map(t => {
                const sz = t.size * k;
                return tri(t.x, g.ys(t.v) + (kind === 'buy' ? 1 : -1) * sz * 0.9, sz, kind === 'buy');
            }).join('');
            if (d) add('path', { d, fill: kind === 'buy' ? th.pos : th.neg, stroke: th.bg, strokeWidth: 1.25 * k, strokeLinejoin: 'round' });
        }
    };

    /** Annotations in time order, plus the anchor ("Shared" / "Published", with its date when `dated`) flagged `acc`. */
    const marks = (withAnchor: boolean, dated = false): Mark[] => [
        ...(withAnchor && m.anchor ? [{ t: m.anchor.t, v: m.anchor.v, label: ANCHOR_LABEL[m.anchor.kind] + (dated ? ` · ${fmtDay(m.anchor.t)}` : ''), acc: true }] : []), ...m.events,
    ].sort((a, b) => a.t - b.t);

    /** Everything drawn by `draw` is clipped to the rect (several plots sharing one canvas). */
    const clip = (id: string, r: { x: number; y: number; width: number; height: number }, draw: () => void) => {
        const at = E.length;
        draw();
        add('g', { clipPath: `url(#${uid}-${id})` }, ...E.splice(at));
        add('clipPath', { id: `${uid}-${id}` }, h('rect', r));
    };

    // Event pills along a lane above the plot, shortened when they'd collide, dropped to a bare dot if still colliding
    const pills = (g: Geo, laneY: number, withAnchor: boolean) => {
        const items = marks(withAnchor);
        const boxes: number[][] = [], fs = 10.5 * k; // ponytail: single lane, stack a second lane if dense events get dropped
        const fit = (lab: string, ex: number) => { const w = tw(lab, fs, 0.56) + 16 * k, L = Math.min(ex - 8 * k, g.x1 - w); return { w, L, clash: boxes.some(b => L < b[1] + 8 * k && L + w > b[0]) }; };
        items.forEach(e => {
            const ex = g.xs(e.t), ey = g.ys(e.v);
            let lab = e.label, f = fit(lab, ex);
            if (f.clash && e.short) { lab = e.short; f = fit(lab, ex); }
            if (!f.clash) {
                boxes.push([f.L, f.L + f.w]);
                add('line', { x1: ex, x2: ex, y1: laneY + 21 * k, y2: ey - 5 * k, stroke: th.text, strokeOpacity: 0.25, strokeWidth: 1 });
                add('rect', { x: f.L, y: laneY, width: f.w, height: 20 * k, rx: 10 * k, fill: e.acc ? A.line : th.surface, stroke: e.acc ? 'none' : th.border });
                T(f.L + 8 * k, laneY + 10 * k, lab, fs, { w: 500, fill: e.acc ? onColor(A.line) : th.text });
            }
            add('circle', { cx: ex, cy: ey, r: 3 * k, fill: th.bg, stroke: th.text, strokeWidth: 1.25 * k });
        });
    };

    // Tooltip: crosshair + a dot per series + a table box
    const tooltip = (g: Geo, t: number | null | undefined, o: { cross: boolean; rx: number }) => {
        if (t == null) return;
        const p = probe(m, t), hx = g.xs(p.t), L0 = m.lines[0];
        const hy = g.ys(L0.y[nearest(L0.t, p.t)]);
        if (o.cross) add('line', { x1: hx, x2: hx, y1: g.y0 - 6 * k, y2: g.y1, stroke: th.text, strokeOpacity: 0.3, strokeWidth: 1 });
        m.lines.forEach((l, i) => add('circle', { cx: hx, cy: g.ys(l.y[nearest(l.t, p.t)]), r: (i ? 3.5 : 4.5) * k, fill: i ? cols[i] : (dark ? '#FFFFFF' : th.text), stroke: th.bg, strokeWidth: 2 * k }));
        const rows: { dot?: string; lead: string; runs: Run[] }[] = m.pct
            ? p.rows.map(r => ({ dot: cols[r.line], lead: r.label, runs: [{ p: priceParts(r.price) }, { p: '  ' + fmtPct(r.pct), fill: pctColor(r.pct), w: 500 }] }))
            : [{ lead: `${p.rows[0].label} price`, runs: [{ p: priceParts(p.rows[0].price) }] }, { lead: sinceLabel, runs: [{ p: fmtPct(p.rows[0].pct), fill: pctColor(p.rows[0].pct), w: 500 }] }];
        const title = data.resolution === 'day' ? `${fmtDay(p.t)}, ${new Date(p.t * 1000).getUTCFullYear()}` : fmtStamp(p.t);
        const valW = (r: Run[]) => r.reduce((a, x) => a + tw(typeof x.p === 'string' ? x.p : partsText(x.p), 11.5 * k, 0.6), 0);
        const w = Math.max(168 * k, ...rows.map(r => tw(r.lead, 11.5 * k) + valW(r.runs) + (r.dot ? 52 : 40) * k)), ht = (38 + rows.length * 18) * k;
        let tx = hx + 14 * k; if (tx + w > g.x1) tx = hx - 14 * k - w;
        const ty = Math.max(g.y0, Math.min(hy - ht - 12 * k, g.y1 - ht));
        add('rect', { x: tx, y: ty, width: w, height: ht, rx: o.rx, fill: th.surface, stroke: th.border });
        T(tx + 12 * k, ty + 16 * k, title, 12 * k, { w: 600 });
        add('line', { x1: tx, x2: tx + w, y1: ty + 30 * k, y2: ty + 30 * k, stroke: th.border });
        rows.forEach((r, j) => {
            const yy = ty + 45 * k + j * 18 * k;
            if (r.dot) add('circle', { cx: tx + 16 * k, cy: yy, r: 3.5 * k, fill: r.dot });
            T(tx + (r.dot ? 26 : 12) * k, yy, r.lead, 11.5 * k, { fill: r.dot ? th.text : th.muted, w: r.dot ? 500 : 400 });
            rich(tx + w - 12 * k, yy, r.runs, 11.5 * k, { a: 'end', font: 'num' });
        });
    };

    return { m, th, A, cols, fonts, dashFor, W, H, k, card, uid, add, T, rich, big, bigW, word, frame, foot, svg, geo, pts, maxPts, yAxis, xAxis, compare, anchorLine, anchorTag, trades, marks, pills, clip, tooltip, lastPrice, sinceStat, sinceLabel, pctColor, subtitle };
}
export type Scene = ReturnType<typeof scene>;

export const done = (S: Scene, g: Geo, at?: Geom['at']) => ({ svg: S.svg, geom: { x0: g.x0, x1: g.x1, t0: S.m.t0, t1: S.m.t1, at } });
// Right-aligned legend on one row: swatch (dashed for comparison series) then label, primary leftmost
export const legend = (S: Scene, xr: number, y: number, fs: number) => {
    for (let i = S.m.lines.length - 1; i >= 0; i--) {
        const label = S.m.lines[i].label;
        S.T(xr, y, label, fs, { fill: S.th.muted, a: 'end' });
        const x = xr - tw(label, fs, 0.6) - 6 * S.k;
        S.add('line', { x1: x - 16 * S.k, x2: x, y1: y, y2: y, stroke: S.cols[i], strokeWidth: 2 * S.k, strokeDasharray: i ? `${3 * S.k} ${2.5 * S.k}` : undefined, strokeLinecap: 'round' });
        xr = x - 30 * S.k;
    }
};

// ---------- Hairline ----------
export const hairline: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size), { m, th, A, k, W, H, T, add } = S, P = 22 * k, n = m.lines.length;
    S.frame();
    const r1 = P + 14 * k;
    T(P, r1, spec.title, 15 * k, { w: 500 });
    T(W - P, r1, S.subtitle, 13 * k, { fill: th.muted, a: 'end' });

    const fs = (n === 1 ? 34 : n === 2 ? 30 : 24) * k;
    let bx = P;
    m.lines.forEach((l, i) => {
        const last = l.c[l.c.length - 1], pct = (last / l.base - 1) * 100, ly = P + 54 * k;
        add('circle', { cx: bx + 4 * k, cy: ly, r: 4 * k, fill: S.cols[i], stroke: th.surface2, strokeWidth: 1.5 * k });
        T(bx + 14 * k, ly, l.label, 12 * k, { w: 500, fill: th.muted });
        S.big(bx - 1 * k, P + 88 * k, last, fs);
        const w = S.bigW(last, fs);
        T(bx + w + 8 * k, P + 92 * k, fmtPct(pct), 13 * k, { w: 500, fill: S.pctColor(pct) });
        bx += w + 90 * k;
    });

    const x0 = P + (m.pct ? 50 : 72) * k, g = S.geo(x0, W - P, P + 128 * k, H - P - 42 * k, 'left', P, x0 - P - 8 * k);
    S.yAxis(g);

    // Area made of 1px vertical hairlines, one per point, fading down
    const gid = `${S.uid}-hg`;
    add('linearGradient', { id: gid, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.y0, x2: 0, y2: g.y1 },
        h('stop', { offset: 0, stopColor: A.line, stopOpacity: spec.theme.mode === 'dark' ? 0.75 : 0.6 }), h('stop', { offset: 1, stopColor: A.line, stopOpacity: 0.02 }));
    const main = S.pts(g, 0, S.maxPts(g, 1 / (4 * k)));
    add('path', { d: main.map(p => `M${f1(p[0])},${f1(p[1] + 1.5 * k)}V${g.y1}`).join(''), stroke: `url(#${gid})`, strokeWidth: 0.9 * k, fill: 'none' });
    S.anchorLine(g);
    S.compare(g, 1 / (4 * k), true);
    add('path', { d: smoothD(main), fill: 'none', stroke: A.line, strokeWidth: 1.75 * k, strokeDasharray: S.dashFor(0, k), strokeLinecap: 'round', strokeLinejoin: 'round' });
    S.anchorTag(g);
    S.trades(g);
    S.pills(g, g.y0 - 13 * k, false);
    S.xAxis(g);
    S.tooltip(g, hover, { cross: true, rx: 10 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- Heat line ----------
export const heat: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size), { m, th, A, k, W, H, T, add } = S, P = 22 * k, n = m.lines.length;
    S.frame();
    const r1 = P + 12 * k;
    T(P, r1, spec.title, 16 * k, { w: 500 });
    if (n > 1) legend(S, W - P, r1, 12 * k);
    const wide = W >= 800;
    if (size.card && wide) T(W - P, P + 44 * k, S.subtitle, 13 * k, { fill: th.muted, a: 'end' });

    const stats: { l: string; big?: number; s?: string; c?: string }[] = [
        { l: n > 1 ? `${m.lines[0].label} price` : 'Price', big: S.lastPrice },
        { l: S.sinceLabel, s: fmtPct(S.sinceStat), c: S.pctColor(S.sinceStat) },
        { l: volumeLabel(spec), s: fmtVolume(data.stats.volume_24h) },
        m.anchor ? { l: ANCHOR_LABEL[m.anchor.kind], s: `${fmtDay(m.anchor.t)}, ${new Date(m.anchor.t * 1000).getUTCFullYear()}` } : { l: 'Range', s: `${fmtDay(m.t0)} – ${fmtDay(m.t1)}` },
    ].slice(0, wide ? 4 : 3);
    let sx = P;
    stats.forEach((s, j) => {
        T(sx, P + 44 * k, s.l, 12 * k, { fill: th.muted });
        if (s.big !== undefined) S.big(sx - 1 * k, P + 68 * k, s.big, 19 * k); else T(sx, P + 68 * k, s.s as string, 19 * k, { w: 500, fill: s.c, ls: '-0.01em' });
        sx += (j === 0 ? 170 : 140) * k;
    });

    const lane = P + 90 * k, g = S.geo(P, W - P - 58 * k, lane + 26 * k, H - P - 40 * k, 'right', W - P - 54 * k, 54 * k);
    S.yAxis(g, { rule: {} });

    // Line colour has meaning: green above the reference price, amber→red below, hard stop at the reference
    const ref = m.anchor?.v ?? m.lines[0].y[0], thr = g.ys(ref), off = Math.max(0, Math.min(1, (thr - g.y0) / (g.y1 - g.y0)));
    const top = spec.theme.mode === 'dark' ? mix(th.pos, '#FFFFFF', 0.25) : th.pos, sg = `${S.uid}-hs`, ag = `${S.uid}-ha`;
    add('linearGradient', { id: sg, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.y0, x2: 0, y2: g.y1 },
        h('stop', { offset: 0, stopColor: top }), h('stop', { offset: off, stopColor: th.pos }), h('stop', { offset: off, stopColor: th.amber }), h('stop', { offset: 1, stopColor: th.neg }));
    add('linearGradient', { id: ag, gradientUnits: 'userSpaceOnUse', x1: 0, y1: g.y0, x2: 0, y2: g.y1 },
        h('stop', { offset: 0, stopColor: th.pos, stopOpacity: 0.22 }), h('stop', { offset: off, stopColor: th.pos, stopOpacity: 0.06 }), h('stop', { offset: off, stopColor: th.neg, stopOpacity: 0.05 }), h('stop', { offset: 1, stopColor: th.neg, stopOpacity: 0.16 }));
    const main = S.pts(g, 0, S.maxPts(g, 2)), d = poly(main);
    add('path', { d: `${d}L${f1(main[main.length - 1][0])},${f1(thr)}L${f1(main[0][0])},${f1(thr)}Z`, fill: `url(#${ag})` });
    S.anchorLine(g, true);
    S.compare(g, 1, false);
    add('path', { d, fill: 'none', stroke: `url(#${sg})`, strokeWidth: 2 * k, strokeDasharray: S.dashFor(0, k), strokeLinejoin: 'round', strokeLinecap: 'round' });
    S.anchorTag(g, true);
    S.trades(g);
    S.pills(g, lane, true);
    S.xAxis(g, { font: 'num' });
    S.tooltip(g, hover, { cross: false, rx: 10 * k });
    S.foot(P);
    return done(S, g);
};

// ---------- Mono report ----------
export const report: Direction = (spec, data, size, hover) => {
    const S = scene(spec, data, size), { m, th, A, k, W, H, T, add } = S, P = 24 * k, n = m.lines.length, fall = th.amber;
    S.frame();
    const r1 = P + 12 * k;
    T(P, r1, spec.title, 18 * k, { w: 600 });
    T(W - P, r1, S.subtitle, 13 * k, { fill: th.muted, a: 'end' });

    const x1 = P + Math.round(W * 0.6) - 62 * k, rx0 = x1 + 70 * k, rxe = W - P;
    const g = S.geo(P, x1, P + 44 * k, H - P - 40 * k, 'right', x1 + 4 * k, 54 * k);
    add('line', { x1: g.x0, x2: g.x1, y1: g.y0, y2: g.y0, stroke: th.grid, strokeWidth: 1 });
    add('line', { x1: g.x0, x2: g.x1, y1: g.y1, y2: g.y1, stroke: th.grid, strokeWidth: 1 });
    S.yAxis(g, { rule: {} });
    S.xAxis(g, { font: 'num', grid: true });

    // Momentum colour: accent while rising, amber while falling, as a horizontal gradient
    const L = m.lines[0], cn = L.c.length, win = Math.max(1, Math.round(cn * 0.05)), stops: [number, string][] = [];
    for (let i = 0; i < cn; i += Math.max(1, Math.round(cn / 20))) {
        const a = L.c[Math.max(0, i - win)], b = L.c[Math.min(cn - 1, i + win)];
        stops.push([(L.t[i] - m.t0) / (m.t1 - m.t0), mix(fall, A.line, Math.max(0, Math.min(1, 0.5 + ((b - a) / a) * 4)))]);
    }
    stops.push([(L.t[cn - 1] - m.t0) / (m.t1 - m.t0), stops[stops.length - 1][1]]);
    const colAt = (t: number) => { const f = (t - m.t0) / (m.t1 - m.t0); let c = stops[0][1]; stops.forEach(s => { if (s[0] <= f) c = s[1]; }); return c; };
    const gid = `${S.uid}-rg`, fg = `${S.uid}-rf`;
    add('linearGradient', { id: gid, gradientUnits: 'userSpaceOnUse', x1: g.x0, y1: 0, x2: g.x1, y2: 0 }, ...stops.map(s => h('stop', { offset: Math.min(1, s[0]), stopColor: s[1] })));
    add('linearGradient', { id: fg, x1: 0, y1: 0, x2: 0, y2: 1 }, h('stop', { offset: 0, stopColor: th.bg, stopOpacity: 0 }), h('stop', { offset: 1, stopColor: th.bg, stopOpacity: 1 }));
    const main = S.pts(g, 0, S.maxPts(g, 1 / (4 * k))), d = smoothD(main);
    add('path', { d: `${d}L${g.x1},${g.y1}L${g.x0},${g.y1}Z`, fill: `url(#${gid})`, fillOpacity: spec.theme.mode === 'dark' ? 0.22 : 0.16 });
    const minY = Math.min(...main.map(p => p[1]));
    add('rect', { x: g.x0, y: minY, width: g.x1 - g.x0, height: g.y1 - minY - 0.5, fill: `url(#${fg})` });
    S.anchorLine(g);
    S.compare(g, 1 / (4 * k), true);
    add('path', { d, fill: 'none', stroke: `url(#${gid})`, strokeWidth: 3 * k, strokeDasharray: S.dashFor(0, k), strokeLinecap: 'round', strokeLinejoin: 'round' });
    S.anchorTag(g);
    S.trades(g);

    // Numbered markers on the line; the numbers key into the table in the side panel
    m.events.forEach((e, j) => {
        const ex = g.xs(e.t), ey = g.ys(e.v), my = Math.max(g.y0 + 9 * k, ey - 18 * k);
        add('line', { x1: ex, x2: ex, y1: my, y2: ey - 4 * k, stroke: th.text, strokeOpacity: 0.3, strokeWidth: 1 });
        add('circle', { cx: ex, cy: ey, r: 3.5 * k, fill: th.bg, stroke: th.text, strokeWidth: 1.5 * k });
        add('circle', { cx: ex, cy: my, r: 7.5 * k, fill: th.text });
        T(ex, my, String(j + 1), 9.5 * k, { fill: th.bg, a: 'middle', w: 600, font: 'num' });
    });
    const pk = L.y.indexOf(Math.max(...L.y)), pkx = g.xs(L.t[pk]), pky = g.ys(L.y[pk]);
    add('circle', { cx: pkx, cy: pky, r: 4 * k, fill: colAt(L.t[pk]) });
    const pkW = tw(partsText(priceParts(L.c[pk])), 12 * k, 0.62), pkLeft = pkx - 8 * k - pkW < g.x0; // flip right when the peak is at the left edge
    S.rich(pkLeft ? pkx + 8 * k : pkx - 8 * k, pky - 14 * k, [{ p: priceParts(L.c[pk]), fill: colAt(L.t[pk]), w: 500 }], 12 * k, { a: pkLeft ? 'start' : 'end', font: 'num' });
    S.tooltip(g, hover, { cross: true, rx: 5 * k });

    // Side panel: big mono stats + events table, so labels never touch the chart
    let y = P + 50 * k;
    const bigSz = (size.card ? 40 : 30) * k;
    if (n === 1) {
        add('rect', { x: rx0, y: y - 4 * k, width: 7 * k, height: 7 * k, rx: 1.5 * k, fill: A.line });
        T(rx0 + 13 * k, y, `${L.label} price`, 12 * k, { fill: th.muted });
        S.big(rx0 - 1 * k, y + 30 * k, S.lastPrice, bigSz, { font: 'num' });
        const txt = fmtPct(S.sinceStat).replace('+', '').replace('−', ''), c = S.pctColor(S.sinceStat);
        add('path', { d: tri(rx0 + 4 * k, y + 58 * k, 8 * k, S.sinceStat >= 0), fill: c });
        T(rx0 + 12 * k, y + 58 * k, txt, 11.5 * k, { fill: c, w: 500, font: 'num' });
        T(rx0 + 12 * k + tw(txt, 11.5 * k, 0.62) + 6 * k, y + 58 * k, S.sinceLabel.toLowerCase(), 11.5 * k, { fill: th.muted });
        y += 92 * k;
        add('rect', { x: rx0, y: y - 4 * k, width: 7 * k, height: 7 * k, rx: 3.5 * k, fill: th.text });
        T(rx0 + 13 * k, y, `${fmtDay(m.t0)} – ${fmtDay(m.t1)}`, 12 * k, { fill: th.muted });
        T(rx0 - 1 * k, y + 30 * k, fmtPct(data.stats.change_pct), bigSz, { w: 500, font: 'num' });
        y += 78 * k;
    } else {
        m.lines.forEach((l, i) => {
            const last = l.c[l.c.length - 1], pct = (last / l.base - 1) * 100;
            add('rect', { x: rx0, y: y - 4 * k, width: 7 * k, height: 7 * k, rx: 1.5 * k, fill: S.cols[i] });
            T(rx0 + 13 * k, y, l.label, 12 * k, { fill: th.muted });
            S.big(rx0 - 1 * k, y + 24 * k, last, (size.card ? 24 : 19) * k, { font: 'num' });
            T(rxe, y + 24 * k, fmtPct(pct), (size.card ? 17 : 14) * k, { fill: S.pctColor(pct), a: 'end', w: 500, font: 'num' });
            y += 56 * k;
        });
    }
    const rowH = 38 * k, rows = Math.max(0, Math.min(m.events.length, Math.floor((H - P - 24 * k - y) / rowH)));
    m.events.slice(0, rows).forEach((e, j) => {
        const yy = y + j * rowH;
        add('line', { x1: rx0, x2: rxe, y1: yy - 14 * k, y2: yy - 14 * k, stroke: th.grid, strokeWidth: 1 });
        T(rx0, yy, `${j + 1}`, 11 * k, { fill: th.muted, font: 'num' });
        T(rx0 + 18 * k, yy, e.label, 12.5 * k);
        S.rich(rx0 + 18 * k, yy + 15 * k, [{ p: `${fmtDay(e.t)} · `, fill: th.muted }, { p: priceParts(e.price) }], 10.5 * k, { font: 'num' });
    });
    S.foot(P);
    return done(S, g);
};
