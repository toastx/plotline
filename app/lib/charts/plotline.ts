// Geometry for the "Plotline" chart style (Claude Design: PlotlineChart.dc.html). Every series is drawn as
// % change from its first close in the visible window, placed by time. Pure, so it runs under `node --test`.
import type { Candle, LineStyle, Theme, ThemeMode, Variant } from '@plotline/types';
import { fmtAxis, fmtDay, fmtPct, fmtPctTick, fmtPrice, lowerBound, nearest, nice, partsText, splitPrice, timeTicks, type Model } from './model.ts';

/** Series 1 cornflower, 2 orange, 3 accent ink (design tokens; the dash pattern tells them apart too). */
const SERIES_COLORS = ['#758BFD', '#FF8600', 'var(--accent-ink)'];
const LEGACY_DEFAULT_ACCENT = '#4ADE80';
/** Default series colours per theme: ink starts with orange, orange with indigo; the other two stay apart from it and from the background (3:1 or better). */
export const SERIES_BY_MODE: Record<ThemeMode, string[]> = {
    light: SERIES_COLORS, dark: SERIES_COLORS,
    ink: ['#FF8600', '#F1F2F6', '#AEB8FE'],
    orange: ['#27187E', '#095A4F', '#8C1034'],
    classic: ['#2962FF', '#E65100', '#00796B'],
};

/** Per-series color and line pattern, honoring `theme.series` overrides with non-colliding defaults. */
export function resolveSeriesStyles(theme?: Theme, count = 3): { color: string; line: LineStyle }[] {
    const mode = theme?.mode ?? 'light';
    // A picked ink colour leads the ink theme's lines, as its orange does
    const palette = mode === 'ink' && theme?.ink ? [theme.ink, ...SERIES_BY_MODE.ink.slice(1)] : SERIES_BY_MODE[mode];
    // An accent left at the neutral default (or the legacy one) means "the theme's first colour"
    const neutral = [LEGACY_DEFAULT_ACCENT, SERIES_COLORS[0]].includes(theme?.accent?.toUpperCase() ?? '') ? undefined : theme?.accent;
    const raw0 = theme?.series?.[0]?.color ?? neutral;
    const primary = raw0 && raw0.toUpperCase() !== LEGACY_DEFAULT_ACCENT ? raw0 : palette[0];
    const used = new Set([primary.toUpperCase()]);
    return Array.from({ length: count }, (_, i) => {
        const color = i === 0 ? primary
            : theme?.series?.[i]?.color || palette.find(c => !used.has(c.toUpperCase())) || palette[i % palette.length];
        used.add(color.toUpperCase());
        return { color, line: theme?.series?.[i]?.line ?? (i === 0 ? 'solid' : 'dotted') };
    });
}
export const PAD = { l: 52, r: 12, t: 40, b: 28 };
const DAY = 86400;
const RANGE_SPANS: Record<string, number> = { '1D': DAY, '7D': 7 * DAY, '1M': 30 * DAY, '3M': 90 * DAY };
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

export type PlotLine = {
    label: string;
    image?: string;
    color: string;
    line: LineStyle;
    t: number[];
    c: number[];
    ohlc: Candle[];
    /** First close at or after the window start; `%` values are rebased to this price. */
    base: number;
    /** % change from `base`. */
    pct: number[];
    change: number;
    price: { muted: string; strong: string; tail: string };
};

/** Each series kept in full so panning/zooming reaches older data, rebased to its first close at or after `from`. */
export function windowLines(m: Model, from: number): PlotLine[] {
    const styles = resolveSeriesStyles(m.spec.theme, m.lines.length);
    return m.lines.map((l, i) => {
        const a = Math.min(lowerBound(l.t, from), l.t.length - 2);
        const base = l.c[a];
        const pct = l.c.map(v => (v / base - 1) * 100);
        const s = splitPrice(l.c[l.c.length - 1]);
        const price = s.dimHead
            ? { muted: partsText(s.head), strong: partsText(s.tail), tail: '' }
            : { muted: '', strong: partsText(s.head), tail: partsText(s.tail) };
        const st = styles[i] ?? { color: SERIES_COLORS[2], line: 'dotted' as LineStyle };
        return { label: l.label, image: l.image, color: m.spec.variant === 'heat' ? 'var(--text-primary)' : st.color, line: st.line, t: l.t, c: l.c, ohlc: l.ohlc, base, pct, change: pct[pct.length - 1], price };
    });
}

export type Geometry = ReturnType<typeof geometry>;

/**
 * Scales, ticks, line paths and the series-1 stems for a `W`×`H` plot spanning `from`..`to` (unix seconds).
 * `refs` are extra % values the y range must include (e.g. the average buy line); `hull` fixes the y range instead (manual y zoom).
 */
export function geometry(lines: PlotLine[], from: number, to: number, W: number, H: number, refs: readonly number[] = [], focus = 0, hull?: readonly [number, number]) {
    let [mn, mx] = hull ?? [0, 0];
    if (!hull) for (const v of [...lines.flatMap(l => l.pct), ...refs]) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const span = mx - mn || 1;
    const step = STEPS.find(s => span / s <= 4) ?? 20000;
    const lo = mn - span * 0.08, hi = mx + span * 0.04;
    const l = PAD.l, r = W - PAD.r, bottom = H - PAD.b;
    const x = (t: number) => l + ((t - from) / (to - from || 1)) * (r - l);
    const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (bottom - PAD.t);

    const yTicks: { top: number; label: string }[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) yTicks.push({ top: y(v), label: fmtPctTick(v) });
    const xTicks = timeTicks(from, to, Math.max(2, Math.floor(W / 90)))
        .map(k => ({ left: x(k.t), label: k.label }))
        .filter(k => k.left > l + 24 && k.left < r - 24);

    // Callers pass already-decimated lines (`thinLine`); stems stay ~3px apart
    const path = (p: PlotLine) => p.t.map((t, k) => `${k ? 'L' : 'M'}${x(t).toFixed(1)} ${y(p.pct[k]).toFixed(1)}`).join('');
    const paths = lines.map(path);
    const s1 = lines[focus] ?? lines[0];
    const p1 = paths[focus] ?? paths[0];
    const stemStep = (r - l) / Math.max(8, Math.floor((r - l) / 3));
    const stems: { t: number; x: number; y: number }[] = [];
    for (let j = 0; j < s1.t.length; j++) {
        const sx = x(s1.t[j]);
        if (!stems.length || sx - stems[stems.length - 1].x >= stemStep) stems.push({ t: s1.t[j], x: sx, y: y(s1.pct[j]) });
    }
    const areaPath = `${p1}L${x(s1.t[s1.t.length - 1]).toFixed(1)} ${bottom.toFixed(1)}L${x(s1.t[0]).toFixed(1)} ${bottom.toFixed(1)}Z`;

    return { x, y, l, r, top: PAD.t - 8, bottom, zeroY: y(0), yTicks, xTicks, paths, stems, areaPath };
}

/** Stroke of a plain (heat, hairline, report) line: `lit` unless another series is focused; dotted is round dots. */
export const plainStroke = (lit: boolean, line: LineStyle) => ({ width: lit ? 2 : 1.5, alpha: lit ? 1 : 0.62, dash: line === 'dotted' ? [0, 5] : [] });

// ---------- the high and the low ----------

/** Which marks to draw, the same on every style: as the theme says, else the high only. */
export const swingMarks = (theme: Theme) => ({ highs: theme.highs ?? true, lows: theme.lows ?? false });

export type Swing = { i: number; high: boolean };
/** The one highest bar (by `hi`) and the one lowest (by `lo`), as wanted. Run over the visible bars only, so they follow the zoom. */
export function extremes(hi: readonly number[], lo: readonly number[], want: { highs: boolean; lows: boolean }): Swing[] {
    if (!hi.length) return [];
    const top = hi.indexOf(Math.max(...hi)), bottom = lo.indexOf(Math.min(...lo));
    return [...(want.highs ? [{ i: top, high: true }] : []), ...(want.lows && bottom !== top ? [{ i: bottom, high: false }] : [])];
}
/** "High $1.23" / "Low $0.98". */
const markLabel = (high: boolean, price: number) => `${high ? 'High' : 'Low'} ${fmtPrice(price)}`;

/** The high and low of a thinned line inside `a`..`b`, placed on `g` and labelled. */
export function lineSwings(l: PlotLine, g: Geometry, a: number, b: number, want: { highs: boolean; lows: boolean }) {
    const i0 = lowerBound(l.t, a), v = l.pct.slice(i0, lowerBound(l.t, b + 1));
    return extremes(v, v, want).map(s => ({ x: g.x(l.t[i0 + s.i]), y: g.y(v[s.i]), high: s.high, label: markLabel(s.high, l.c[i0 + s.i]) }));
}

/** The high and low of candle bars: the highest wick top and the lowest wick bottom. */
export const candleSwings = (bars: Bar[], want: { highs: boolean; lows: boolean }) =>
    extremes(bars.map(b => b.c[2]), bars.map(b => b.c[3]), want).map(({ i, high }) => {
        const b = bars[i];
        return { x: b.x, y: high ? b.wick[0] : b.wick[1], high, label: markLabel(high, b.c[high ? 2 : 3]) };
    });

/** A mark's label pill (`w` wide, 20 high): above a high and below a low; without room there, beside the point. Always inside the plot. */
export function swingPill(p: { x: number; y: number; high: boolean }, w: number, box: { l: number; r: number; top: number; bottom: number }) {
    const top = p.high ? p.y - 28 : p.y + 8;
    if (top >= box.top && top + 20 <= box.bottom) return { left: Math.min(Math.max(p.x - w / 2, box.l), box.r - w), top, w };
    return { left: p.x + 10 + w <= box.r ? p.x + 10 : p.x - 10 - w, top: Math.min(Math.max(p.y - 10, box.top), box.bottom - 20), w };
}

export type Pt = [number, number];

/** Monotone cubic (Fritsch-Carlson) through `pts`, ascending in x: it never overshoots the points, so a flat run stays flat. */
export function curvePath(pts: Pt[]): string {
    const n = pts.length, f = (v: number) => v.toFixed(1);
    const h = pts.slice(1).map((p, i) => p[0] - pts[i][0]);
    const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (h[i] || 1));
    const m = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
    d.forEach((s, i) => {
        if (s === 0) { m[i] = m[i + 1] = 0; return; }
        const a = m[i] / s, b = m[i + 1] / s, r = a * a + b * b;
        if (r > 9) { const t = 3 / Math.sqrt(r); m[i] = t * a * s; m[i + 1] = t * b * s; }
    });
    return pts.reduce((p, [x1, y1], i) => {
        if (!i) return `M${f(x1)} ${f(y1)}`;
        const [x0, y0] = pts[i - 1], k = h[i - 1] / 3;
        return `${p}C${f(x0 + k)} ${f(y0 + m[i - 1] * k)} ${f(x1 - k)} ${f(y1 - m[i] * k)} ${f(x1)} ${f(y1)}`;
    }, '');
}

/** Step-after path through `pts` for bench: a level holds until the next x, then changes over the last 30% of that interval along a cubic with horizontal tangents. */
export function smoothStepPath(pts: Pt[]): string {
    const f = (n: number) => n.toFixed(1);
    return pts.reduce((d, [x1, y1], i) => {
        if (!i) return `M${f(x1)} ${f(y1)}`;
        const [x0, y0] = pts[i - 1], xs = x1 - (x1 - x0) * 0.3, xm = (xs + x1) / 2;
        return `${d}H${f(xs)}C${f(xm)} ${f(y0)} ${f(xm)} ${f(y1)} ${f(x1)} ${f(y1)}`;
    }, '');
}

/** The variants drawn from resampled points, about one bucket per `px` of plot width, joined by `path`. */
const SAMPLED: Partial<Record<Variant, { px: number; path: (pts: Pt[]) => string }>> = { curve: { px: 6, path: curvePath }, bench: { px: 12, path: smoothStepPath } };
export const isSampled = (v: Variant) => v in SAMPLED;

/** Number of M4 bucket columns across a `W`px-wide plot: one per `px` for sampled variants, else one per pixel column. */
export const maxPoints = (variant: Variant, W: number) => {
    const plotW = Math.max(2, Math.floor(W - PAD.l - PAD.r));
    const px = SAMPLED[variant]?.px;
    return px ? Math.max(2, Math.ceil(plotW / px)) : plotW;
};

/**
 * `l` cut to `a`..`b` (one point past each edge) using time-anchored M4 decimation (first/min/max/last per bucket).
 * Bucket width is quantized to a power-of-2 multiple of candle spacing and anchored to unix time, so panning never
 * reshapes the line, zooming stays nested, spikes survive, and fewer candles than `cols` draw in full.
 */
export function thinLine(l: PlotLine, a: number, b: number, cols: number): PlotLine {
    const lo = Math.min(Math.max(0, lowerBound(l.t, a) - 1), l.t.length - 2), hi = Math.max(lo + 2, Math.min(l.t.length, lowerBound(l.t, b) + 1));
    const dt = l.t.length > 1 ? (l.t[l.t.length - 1] - l.t[0]) / (l.t.length - 1) : 0;
    const raw = dt > 0 && cols > 0 ? (b - a) / (cols * dt) : 0;
    let idx: number[];
    if (raw <= 1 || hi - lo <= cols) {
        idx = Array.from({ length: hi - lo }, (_, k) => lo + k);
    } else {
        const mult = 2 ** Math.ceil(Math.log2(raw));
        const bucketSec = dt * mult;
        idx = [];
        let cur = Math.floor(l.t[lo] / bucketSec);
        let first = lo, last = lo, minI = lo, maxI = lo;
        const flush = () => {
            for (const j of [first, minI, maxI, last].sort((x, y) => x - y)) {
                if (idx[idx.length - 1] !== j) idx.push(j);
            }
        };
        for (let j = lo + 1; j < hi; j++) {
            const bk = Math.floor(l.t[j] / bucketSec);
            if (bk !== cur) {
                flush();
                cur = bk; first = last = minI = maxI = j;
            } else {
                last = j;
                if (l.c[j] < l.c[minI]) minI = j;
                if (l.c[j] > l.c[maxI]) maxI = j;
            }
        }
        flush();
    }
    return { ...l, t: idx.map(j => l.t[j]), c: idx.map(j => l.c[j]), pct: idx.map(j => l.pct[j]) };
}

/** Per series, the line path and the path of the area between it and `floor` (the plot bottom unless given). `vis` is what `g` was built from. */
export function seriesPaths(vis: PlotLine[], g: Geometry, variant: Variant, floor = g.bottom) {
    const look = SAMPLED[variant], f = (n: number) => n.toFixed(1);
    return vis.map((l, i) => {
        const d = look ? look.path(l.t.map((t, j): Pt => [g.x(t), g.y(l.pct[j])])) : g.paths[i];
        return { d, area: `${d}L${f(g.x(l.t[l.t.length - 1]))} ${f(floor)}L${f(g.x(l.t[0]))} ${f(floor)}Z` };
    });
}

/**
 * Heat is green above a reference and red below it: the anchor's price when the focused line is line 0 and there is an anchor,
 * else the start of the range. `thr` is that level's y, `off` where it sits in the plot from the top (0..1), for the gradient's hard stop.
 */
export function heatSplit(m: Model, lines: PlotLine[], g: Geometry, focus: number) {
    const thr = g.y(focus === 0 && m.anchor ? pctOf(lines[0], m.anchor.price) : 0);
    return { thr, off: Math.max(0, Math.min(1, (thr - g.top) / (g.bottom - g.top))) };
}
/** Opacity of the heat fill: green at the top and at the split, red at the split and at the bottom. */
export const HEAT_FILL = { posTop: 0.22, posSplit: 0.06, negSplit: 0.05, negBottom: 0.16 };

/** The variants that style each series by itself (heat, hairline and report style the focused one). */
export type SeriesVariant = 'layers' | 'curve' | 'bench';
export const isSeriesVariant = (v: Variant): v is SeriesVariant => v === 'layers' || v === 'curve' || v === 'bench';

/** Stroke of a series in plot px; `on` is the focused one (bench draws the others dashed). */
export const seriesStroke = (v: SeriesVariant, on: boolean, color: string) =>
    ({ color, width: v === 'bench' && on ? 1.5 : 1.25, dash: v === 'bench' && !on ? [4, 3] : [] as number[] });

/** What fills the area under a series: a fade (top and bottom opacity), a 6px dot grid or a 45° hatch. */
export type Fill = { kind: 'fade'; color: string; top: number; bottom: number } | { kind: 'dots' | 'hatch'; color: string; alpha: number };
export const seriesFill = (v: SeriesVariant, on: boolean, color: string): Fill | undefined => {
    switch (v) {
        case 'layers': return { kind: 'fade', color, top: 0.18, bottom: 0.03 };
        case 'curve': return { kind: 'dots', color, alpha: 0.5 };
        case 'bench': return on ? { kind: 'hatch', color, alpha: 0.2 } : undefined;
    }
};

/** Round prices of line `base` (its first close), placed on the % scale `g` draws in: a tick about every 44px. */
export function priceTicks(g: Geometry, base: number, H: number) {
    const slope = g.y(1) - g.y(0), at = (py: number) => base * (1 + (py - g.y(0)) / slope / 100);
    const [pa, pb] = [at(PAD.t), at(H - PAD.b)], nt = nice(Math.min(pa, pb), Math.max(pa, pb), Math.max(4, Math.round((H - PAD.t - PAD.b) / 44)));
    return nt.t.map(p => ({ top: g.y((p / base - 1) * 100), label: partsText(fmtAxis(p, nt.step)) }));
}

// ---------- candles (Recharts: a Bar over [low, high] with a custom body) ----------

/** Merge candles into groups of `n` on a fixed index grid (`lo` = index of `k[0]`), so panning never regroups them. */
export function bucket(k: Candle[], lo: number, n: number): Candle[] {
    const out: Candle[] = [];
    k.forEach((c, i) => {
        const p = out[out.length - 1];
        if (p && (lo + i) % n) { p[2] = Math.max(p[2], c[2]); p[3] = Math.min(p[3], c[3]); p[4] = c[4]; p[5] += c[5]; }
        else out.push([...c]);
    });
    return out;
}

/** One candle in plot px. `wick` and `body` are [top, bottom] y. */
export type Bar = { c: Candle; x: number; up: boolean; wick: [number, number]; body: [number, number] };

/**
 * Candles over the full plot between `from` and `to`, merged until a bar is about 4px wide; `dt` is the seconds one candle spans.
 * `adj` reshapes the auto price range (manual y zoom).
 */
export function candleGeometry(line: PlotLine, from: number, to: number, W: number, H: number, dt: number, adj?: (lo: number, hi: number) => [number, number]) {
    const l = PAD.l, r = W - PAD.r, top = PAD.t, bottom = H - PAD.b;
    const i0 = Math.max(0, lowerBound(line.t, from) - 1), i1 = Math.min(line.t.length, lowerBound(line.t, to) + 1);
    const n = Math.max(1, Math.ceil((i1 - i0) / ((r - l) / 4))), slot = dt * n;
    const k = bucket(line.ohlc.slice(i0, i1), i0, n);
    const mn = Math.min(...k.map(c => c[3])), mx = Math.max(...k.map(c => c[2])), span = mx - mn || Math.abs(mx) || 1;
    const [lo, hi] = adj ? adj(mn - span * 0.06, mx + span * 0.06) : [mn - span * 0.06, mx + span * 0.06];
    // half a slot of room at each end, so the first and last candle sit inside the plot
    const x = (t: number) => l + ((t - from + slot / 2) / (to - from + slot)) * (r - l);
    const y = (p: number) => top + (1 - (p - lo) / (hi - lo)) * (bottom - top);
    const bars = k.map((c): Bar => {
        const [t, o, h, low, cl] = c, yo = y(o), yc = y(cl), yt = Math.min(yo, yc);
        return { c, x: x(t), up: cl >= o, wick: [y(h), y(low)], body: [yt, Math.max(Math.max(yo, yc), yt + 1)] };
    });
    const nt = nice(lo, hi, Math.max(3, Math.round((bottom - top) / 44)));
    return {
        l, r, top, bottom, bars,
        bw: Math.min(24, Math.max(1, ((r - l) * slot) / (to - from + slot) * 0.7)),
        yTicks: nt.t.map(p => ({ top: y(p), label: partsText(fmtAxis(p, nt.step)) })),
        xTicks: timeTicks(from, to, Math.max(2, Math.floor((r - l) / 80))).map(tk => ({ left: x(tk.t), label: tk.label })).filter(tk => tk.left > l + 20 && tk.left < r - 20),
    };
}

/** Index of the line that carries the wallet overlay (matches onchain address or CEX coin id). */
const walletLine = (m: Model) => Math.max(0, m.data.series.findIndex((s, i) => {
    const sp = m.spec.series[i];
    return s.address === m.spec.wallet?.token || (sp?.kind === 'coin' && sp.id === m.spec.wallet?.token);
}));
/** % value of `price` on a window line. */
export const pctOf = (l: PlotLine, price: number) => (price / l.base - 1) * 100;

const ANCHOR_WORD = { called: 'Shared', published: 'Published' } as const;

/** The `area` kind's reference line (Recharts ReferenceLine): the anchor price as a % on line 0, with its label. */
export const anchorLevel = (m: Model, lines: PlotLine[]) =>
    m.kind === 'area' && m.anchor ? { v: pctOf(lines[0], m.anchor.price), label: `${ANCHOR_WORD[m.anchor.kind]} ${fmtPrice(m.anchor.price)}` } : undefined;

/** % values the y range must include besides the lines: the average buy and the anchor level (Recharts `ifOverflow="extendDomain"`). */
export function lineRefs(m: Model, lines: PlotLine[]): number[] {
    const out = [anchorLevel(m, lines)?.v];
    if (m.wallet && m.wallet.avgBuy > 0) out.push(pctOf(lines[walletLine(m)], m.wallet.avgBuy));
    return out.filter((v): v is number => v !== undefined);
}
const pillW = (text: string) => text.length * 6.6 + 34; // ponytail: estimated pill width, measure the DOM if labels clip

/** The anchor's pill as drawn: `w` its text's width plus 20 padding, to the right of the anchor line or, when flipped, to its left. */
export const anchorPill = (a: { label: string; labelX: number; flip: boolean }, w: (s: string) => number) => {
    const pw = w(a.label) + 20;
    return { left: a.flip ? a.labelX - pw : a.labelX, w: pw };
};

/**
 * The annotation pills of line 0's events: each its own, `w(label) + 32` wide, centred on its point but kept inside the plot, in rows from the top
 * (24 high, 28 apart) where it would touch another pill. The anchor's pill holds the first spot of the top row; a fifth row is dropped.
 */
export function eventPills(m: Model, l0: PlotLine, g: Geometry, anchor: { left: number; w: number } | undefined, inView: (t: number) => boolean, w: (s: string) => number) {
    const taken: number[][][] = anchor ? [[[anchor.left, anchor.left + anchor.w]]] : [];
    return m.events.filter(e => inView(e.t) && e.t >= l0.t[0]).map(e => {
        const pw = w(e.label) + 32, ex = g.x(e.t), left = Math.min(Math.max(ex - pw / 2, g.l), g.r - pw);
        let row = 0;
        while (taken[row]?.some(([a, b]) => left < b + 6 && left + pw > a - 6)) row++;
        (taken[row] ??= []).push([left, left + pw]);
        return { e, ex, ey: g.y(l0.pct[nearest(l0.t, e.t)]), left, w: pw, y: 4 + row * 28 };
    }).filter(n => n.y <= 4 + 3 * 28);
}

/**
 * Everything drawn on top of the lines besides the annotation pills (see `eventPills`): the shared/published anchor with its "since" badge,
 * wallet trade markers (same-side markers closer than `gap` px merge) and the average-buy line.
 */
export function overlays(m: Model, lines: PlotLine[], g: Geometry, gap = 14) {
    const s1 = lines[0];

    let anchor: { x: number; label: string; labelX: number; flip: boolean; since?: { text: string; up: boolean; x: number; y: number } } | undefined;
    if (m.anchor && m.anchor.t >= s1.t[0]) {
        const x = g.x(m.anchor.t), label = `${ANCHOR_WORD[m.anchor.kind]} · ${fmtDay(m.anchor.t)}`, w = pillW(label);
        const flip = x + 8 + w > g.r, labelX = flip ? x - 8 : x + 8;
        const pct = (s1.c[s1.c.length - 1] / m.anchor.price - 1) * 100;
        const end = s1.t.length - 1;
        anchor = {
            x, label, labelX, flip,
            since: g.x(s1.t[end]) - x > 140 ? { text: `${fmtPct(pct)} since ${ANCHOR_WORD[m.anchor.kind].toLowerCase()}`, up: pct >= 0, x: g.x(s1.t[end]), y: g.y(s1.pct[end]) } : undefined,
        };
    }

    const wl = lines[walletLine(m)];
    const raw: { x: number; v: number; kind: 'buy' | 'sell'; usd: number }[] = [];
    const open: Record<'buy' | 'sell', { x0: number; n: number; i: number } | undefined> = { buy: undefined, sell: undefined };
    for (const t of [...m.trades].sort((a, b) => a.t - b.t)) {
        if (t.t < wl.t[0]) continue;
        const x = g.x(t.t), v = pctOf(wl, t.price), c = open[t.kind];
        if (c && x - c.x0 < gap) { const o = raw[c.i]; o.v = (o.v * c.n + v) / (c.n + 1); o.usd += t.usd; c.n++; }
        else { open[t.kind] = { x0: x, n: 1, i: raw.length }; raw.push({ x, v, kind: t.kind, usd: t.usd }); }
    }
    const maxUsd = Math.max(1e-12, ...raw.map(r => r.usd));
    const trades = raw.map(r => {
        const s = 6 + 5 * Math.sqrt(r.usd / maxUsd), up = r.kind === 'buy', y = g.y(r.v) + (up ? s + 8 : -s - 8);
        return { kind: r.kind, d: tri(r.x, y, s, up) };
    });
    const avg = m.wallet && m.wallet.avgBuy > 0 ? { y: g.y(pctOf(wl, m.wallet.avgBuy)), label: `Avg buy ${fmtPrice(m.wallet.avgBuy)}` } : undefined;

    return { anchor, trades, avg };
}

/** Triangle of half-width `s` centred on (x, y): pointing up for buys, down for sells. */
const tri = (x: number, y: number, s: number, up: boolean) => up
    ? `M${x} ${y - s}L${x + s} ${y + s * 0.8}L${x - s} ${y + s * 0.8}Z`
    : `M${x - s} ${y - s * 0.8}L${x + s} ${y - s * 0.8}L${x} ${y + s}Z`;

/**
 * Zoom preset buttons (1D, 7D, 1M, 3M): each shown only if the loaded data is at least that long and holds at least 6 candles.
 * They are client-side windows into the loaded data, not refetches.
 */
export function visibleRanges(m: Model): string[] {
    return Object.keys(RANGE_SPANS).filter(k => RANGE_SPANS[k] <= m.t1 - m.t0 && RANGE_SPANS[k] / m.dt >= 6);
}
/** Window start (unix seconds) for a toolbar range; a window that would start within a day of the data's start takes all of it. */
export const rangeFrom = (m: Model, key: string) => {
    const from = m.t1 - (RANGE_SPANS[key] || Infinity);
    return from - m.t0 < DAY ? m.t0 : from;
};

/** Signed percent with exactly one decimal, even above 100% (the tooltip's "+12.4%"). */
const pct1 = (p: number) => `${p < 0 ? '−' : '+'}${Math.abs(p).toFixed(1)}%`;

/** "Sun, Oct 3, 2026" in UTC. */
export const fmtHoverDate = (t: number) => new Date(t * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The hover state at time `t`: the nearest focused-series candle, its position and one value row per series. */
export function hoverAt(lines: PlotLine[], g: Geometry, t: number, focus = 0) {
    const s1 = lines[focus] ?? lines[0];
    const i = nearest(s1.t, t), ht = s1.t[i], idx = (l: PlotLine) => nearest(l.t, ht);
    return {
        t: ht,
        hx: g.x(ht),
        hy1: g.y(s1.pct[i]),
        hy2: lines[1] ? g.y(lines[1].pct[idx(lines[1])]) : undefined,
        ys: lines.map((l, j) => ({ y: g.y(l.pct[idx(l)]), color: l.color, focus: j === focus })),
        date: fmtHoverDate(ht),
        rows: lines.map(l => ({ label: l.label, color: l.color, value: pct1(l.pct[idx(l)]) })),
    };
}
/** Tooltip box position: right of the crosshair, flipped left near the edge; y clamped inside the plot. */
export const tooltipPos = (hx: number, W: number, hy1: number, H: number, boxH = 100) => ({
    left: hx + 196 > W ? hx - 196 : hx + 12,
    top: Math.max(36, Math.min(hy1 - 110, H - 28 - boxH)),
});
