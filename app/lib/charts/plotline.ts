// Geometry for the "Plotline" chart style (Claude Design: PlotlineChart.dc.html). Every series is drawn as
// % change from its first close in the visible window, placed by time. Pure, so it runs under `node --test`.
import type { Candle, LineStyle, Theme } from '@plotline/types';
import { fmtAxis, fmtDay, fmtPct, fmtPctTick, fmtPrice, lowerBound, nearest, nice, partsText, splitPrice, thin, timeTicks, type Model } from './model.ts';

/** Series 1 cornflower, 2 orange, 3 accent ink (design tokens; the dash pattern tells them apart too). */
export const SERIES_COLORS = ['#758BFD', '#FF8600', 'var(--accent-ink)'];
const LEGACY_DEFAULT_ACCENT = '#4ADE80';

/** Ordered series colors anchored by `accent` (falling back to cornflower for unset or legacy default). */
export function resolveSeriesColors(accent?: string): string[] {
    const primary = accent && accent.toUpperCase() !== LEGACY_DEFAULT_ACCENT ? accent : SERIES_COLORS[0];
    return [primary, ...SERIES_COLORS.filter(c => c.toUpperCase() !== primary.toUpperCase())];
}

/** Per-series color and line pattern, honoring `theme.series` overrides with non-colliding defaults. */
export function resolveSeriesStyles(theme?: Theme, count = 3): { color: string; line: LineStyle }[] {
    const raw0 = theme?.series?.[0]?.color ?? theme?.accent;
    const primary = raw0 && raw0.toUpperCase() !== LEGACY_DEFAULT_ACCENT ? raw0 : SERIES_COLORS[0];
    const used = new Set<string>([primary.toUpperCase()]);
    const defaults = [SERIES_COLORS[0], SERIES_COLORS[1], SERIES_COLORS[2]];
    return Array.from({ length: count }, (_, i) => {
        let color: string;
        if (i === 0) {
            color = primary;
        } else {
            const custom = theme?.series?.[i]?.color;
            if (custom) {
                color = custom;
            } else {
                const fallback = defaults.find(c => !used.has(c.toUpperCase())) ?? SERIES_COLORS[i % SERIES_COLORS.length];
                color = fallback;
            }
            used.add(color.toUpperCase());
        }
        const line: LineStyle = theme?.series?.[i]?.line ?? (i === 0 ? 'solid' : 'dotted');
        return { color, line };
    });
}
export const PAD = { l: 52, r: 12, t: 40, b: 28 };
const DAY = 86400;
const RANGE_SPANS: Record<string, number> = { '1D': DAY, '7D': 7 * DAY, '1M': 30 * DAY, '3M': 90 * DAY, '1Y': 365 * DAY };
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000];

export type PlotLine = {
    label: string;
    image?: string;
    color: string;
    line: LineStyle;
    t: number[];
    c: number[];
    ohlc: Candle[];
    /** % change from `c[0]`, the first close inside the window. */
    pct: number[];
    change: number;
    price: { muted: string; strong: string; tail: string };
};

/** Each series cut to the window starting at `from`, rebased to its first close there (at least 2 points kept). */
export function windowLines(m: Model, from: number): PlotLine[] {
    const styles = resolveSeriesStyles(m.spec.theme, m.lines.length);
    return m.lines.map((l, i) => {
        const a = Math.min(lowerBound(l.t, from), l.t.length - 2);
        const t = l.t.slice(a), c = l.c.slice(a), ohlc = l.ohlc.slice(a), base = c[0];
        const pct = c.map(v => (v / base - 1) * 100);
        const s = splitPrice(c[c.length - 1]);
        const price = s.dimHead
            ? { muted: partsText(s.head), strong: partsText(s.tail), tail: '' }
            : { muted: '', strong: partsText(s.head), tail: partsText(s.tail) };
        const st = styles[i] ?? { color: SERIES_COLORS[2], line: 'dotted' as LineStyle };
        return { label: l.label, image: l.image, color: st.color, line: st.line, t, c, ohlc, pct, change: pct[pct.length - 1], price };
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

    // ~2 points per px is plenty for the line; stems sit ~3px apart like design 2a
    const path = (p: PlotLine) => thin(p.t.length, Math.ceil(W / 2)).map((j, k) => `${k ? 'L' : 'M'}${x(p.t[j]).toFixed(1)} ${y(p.pct[j]).toFixed(1)}`).join('');
    const paths = lines.map(path);
    const s1 = lines[focus] ?? lines[0];
    const p1 = paths[focus] ?? paths[0];
    const stems = thin(s1.t.length, Math.max(8, Math.floor((r - l) / 3))).map(j => ({ t: s1.t[j], x: x(s1.t[j]), y: y(s1.pct[j]) }));
    const areaPath = `${p1}L${x(s1.t[s1.t.length - 1]).toFixed(1)} ${bottom.toFixed(1)}L${x(s1.t[0]).toFixed(1)} ${bottom.toFixed(1)}Z`;
    const pk = s1.pct.indexOf(Math.max(...s1.pct));
    const peak = {
        x: x(s1.t[pk]),
        y: y(s1.pct[pk]),
        priceLabel: `${s1.price.muted}${s1.price.strong}${s1.price.tail}`,
        pctLabel: fmtPct(s1.pct[pk]),
        rawPrice: fmtPrice(s1.c[pk]),
    };

    return { x, y, l, r, top: PAD.t - 8, bottom, zeroY: y(0), yTicks, xTicks, paths, stems, areaPath, peak };
}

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

/** Index of the line that carries the wallet overlay (the series whose address is the wallet token). */
export const walletLine = (m: Model) => Math.max(0, m.data.series.findIndex(s => s.address === m.spec.wallet?.token));
/** % value of `price` on a window line. */
export const pctOf = (l: PlotLine, price: number) => (price / l.c[0] - 1) * 100;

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

export type Overlays = ReturnType<typeof overlays>;

/**
 * Everything drawn on top of the lines: the shared/published anchor with its "since" badge, annotation pins
 * (pills that would collide fall back to the short label, then to a bare line), wallet trade markers
 * (same-side markers closer than `gap` px merge) and the average-buy line.
 */
export function overlays(m: Model, lines: PlotLine[], g: Geometry, gap = 14) {
    const s1 = lines[0], at = (l: PlotLine, t: number) => l.pct[nearest(l.t, t)];
    const taken: [number, number][] = [];
    const fits = (a: number, b: number) => !taken.some(([c, d]) => a < d + 6 && b > c - 6);

    let anchor: { x: number; label: string; labelX: number; flip: boolean; since?: { text: string; up: boolean; x: number; y: number } } | undefined;
    if (m.anchor && m.anchor.t >= s1.t[0]) {
        const x = g.x(m.anchor.t), label = `${ANCHOR_WORD[m.anchor.kind]} · ${fmtDay(m.anchor.t)}`, w = pillW(label);
        const flip = x + 8 + w > g.r, labelX = flip ? x - 8 : x + 8;
        taken.push(flip ? [labelX - w, labelX] : [labelX, labelX + w]);
        const pct = (s1.c[s1.c.length - 1] / m.anchor.price - 1) * 100;
        const end = s1.t.length - 1;
        anchor = {
            x, label, labelX, flip,
            since: g.x(s1.t[end]) - x > 140 ? { text: `${fmtPct(pct)} since ${ANCHOR_WORD[m.anchor.kind].toLowerCase()}`, up: pct >= 0, x: g.x(s1.t[end]), y: g.y(s1.pct[end]) } : undefined,
        };
    }

    const events = m.events.filter(e => e.t >= s1.t[0]).map(e => {
        const x = g.x(e.t), y = g.y(at(s1, e.t));
        const pick = [e.label, e.short].find(t => { const w = pillW(t), c = Math.min(Math.max(x, g.l + w / 2), g.r - w / 2); return fits(c - w / 2, c + w / 2); });
        if (pick === undefined) return { x, y };
        const w = pillW(pick), cx = Math.min(Math.max(x, g.l + w / 2), g.r - w / 2);
        taken.push([cx - w / 2, cx + w / 2]);
        return { x, y, pill: { text: pick, cx } };
    });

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

    return { anchor, events, trades, avg };
}

/** Triangle of half-width `s` centred on (x, y): pointing up for buys, down for sells. */
const tri = (x: number, y: number, s: number, up: boolean) => up
    ? `M${x} ${y - s}L${x + s} ${y + s * 0.8}L${x - s} ${y + s * 0.8}Z`
    : `M${x - s} ${y - s * 0.8}L${x + s} ${y - s * 0.8}L${x} ${y + s}Z`;

/**
 * Toolbar ranges for this data: the ones shorter than the loaded span that still hold at least 6 candles, then ALL.
 * They are client-side windows into the loaded data, not refetches.
 */
export function visibleRanges(m: Model): string[] {
    const span = m.t1 - m.t0;
    return [...Object.keys(RANGE_SPANS).filter(k => RANGE_SPANS[k] < span && RANGE_SPANS[k] / m.dt >= 6), 'ALL'];
}
/** Window start (unix seconds) for a toolbar range. */
export const rangeFrom = (m: Model, key: string) => (key === 'ALL' || !RANGE_SPANS[key] ? m.t0 : Math.max(m.t0, m.t1 - RANGE_SPANS[key]));

/** Time under a pointer at plot x `px` (unix seconds), or null outside the plot. */
export const timeAt = (g: Geometry, from: number, to: number, px: number) => (px < g.l || px > g.r ? null : from + ((px - g.l) / (g.r - g.l)) * (to - from));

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
