// Everything the three SVG renderers and the canvas chart share: colour + number + time formatting,
// and `buildModel`, which turns (ChartSpec, ChartData) into time-placed, theme-independent geometry inputs.
// Only type imports from the generated contract, so this file also runs untransformed under `node --test`.
import type { AnchorKind, ChartData, ChartSpec, Resolution } from '@plotline/types';

// ---------- colour helpers ----------
const rgb = (x: string) => { x = x.replace('#', ''); return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)); };
const hex = (a: number[]) => '#' + a.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const lum = (x: string) => rgb(x).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: string, b: string) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
export const mix = (a: string, b: string, t: number) => { const A = rgb(a), B = rgb(b); return hex(A.map((v, i) => v + (B[i] - v) * t)); };
// Nudge a colour toward white/black until it meets the contrast target against the background
const lift = (c: string, bg: string, t: number, dark?: boolean) => { let x = c, i = 0; while (contrast(x, bg) < t && i < 40) { x = mix(x, dark ? '#FFFFFF' : '#000000', 0.05); i++; } return x; };
export const accOf = (a: string, bg: string, dark?: boolean) => ({ line: lift(a, bg, dark ? 4.5 : 3, dark) });
export const onColor = (c: string) => contrast('#FFFFFF', c) >= contrast('#0B0B0C', c) ? '#FFFFFF' : '#0B0B0C';

export const paletteOf = (dark?: boolean) => dark
    ? { bg: '#0B0B0C', border: '#1F2023', text: '#F4F4F5', muted: '#8A8B91', dim: '#6E6F75', grid: '#1C1D21', surface: '#141517', surface2: '#26272B', pos: '#4ADE80', neg: '#F87171', amber: '#FBBF24', teal: '#2DD4BF', violet: '#A78BFA' }
    : { bg: '#FFFFFF', border: '#E6E6E9', text: '#0B0B0C', muted: '#5F6066', dim: '#8A8B91', grid: '#EFEFF1', surface: '#F4F4F5', surface2: '#FFFFFF', pos: '#15803D', neg: '#DC2626', amber: '#B45309', teal: '#0F766E', violet: '#7C3AED' };
export type Palette = ReturnType<typeof paletteOf>;

/** Series 0 takes the spec accent, comparison series take fixed hues. */
export const seriesColors = (th: Palette, accent: string) => [accent, th.teal, th.violet];

// ---------- price formatting ----------
/** A run of text, or a subscript run (sub-cent zero count: 0.0₄101 is `['$0.0', {sub:'4'}, '101']`). */
export type Part = string | { sub: string };

const subDigits = '₀₁₂₃₄₅₆₇₈₉';
export const partsText = (p: Part[]) => p.map(x => typeof x === 'string' ? x : [...x.sub].map(d => subDigits[+d]).join('')).join('');

export function priceParts(v: number): Part[] {
    if (v >= 1000) return ['$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
    if (v >= 1) return ['$' + v.toFixed(2)];
    if (v >= 0.01) return ['$' + v.toFixed(4)];
    if (!(v > 0)) return ['$0.00'];
    const [m, e] = v.toExponential(2).split('e');
    const zeros = -Number(e) - 1, digits = m.replace('.', '');
    return zeros >= 3 ? ['$0.0', { sub: String(zeros) }, digits] : ['$0.' + '0'.repeat(zeros) + digits];
}
export const fmtPrice = (v: number) => partsText(priceParts(v));

/** Split a price so the less important half can be dimmed: "$0.0₄" + "101" or "$1,234" + ".56". */
export function splitPrice(v: number): { head: Part[]; tail: Part[]; dimHead: boolean } {
    const p = priceParts(v), last = p[p.length - 1] as string;
    if (v >= 1) { const i = last.lastIndexOf('.'); return { head: [last.slice(0, i)], tail: [last.slice(i)], dimHead: false }; }
    if (p.length > 1) return { head: p.slice(0, -1), tail: [last], dimHead: true };
    const m = last.match(/^(\$0\.0*)(.*)$/) as RegExpMatchArray;
    return { head: [m[1]], tail: [m[2]], dimHead: true };
}

/** Axis label with as many decimals as the tick step needs; sub-cent values are compressed. */
export function fmtAxis(v: number, step: number): Part[] {
    const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    if (v > 0 && v < 0.001) {
        const frac = v.toFixed(d).split('.')[1] || '';
        const z = (frac.match(/^0*/) || [''])[0].length;
        if (z >= 3) return ['0.0', { sub: String(z) }, frac.slice(z)];
    }
    return [v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })];
}
export const fmtPct = (p: number) => { const a = Math.abs(p); return (p >= 0 ? '+' : '−') + (a >= 100 ? Math.round(a) : a.toFixed(1)) + '%'; };
export const fmtPctTick = (t: number) => (t > 0 ? '+' : t < 0 ? '−' : '') + Math.abs(t) + '%';
const compact = (v: number) => (v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : v.toFixed(0));
export const fmtCompact = (v: number) => '$' + compact(v);
/** 24h volume in USD. Onchain series report the token's single most liquid pool, coin series CoinGecko's rolling 24h. */
export const fmtVolume = fmtCompact;
export const volumeLabel = (spec: ChartSpec) => (spec.series[0]?.kind === 'onchain' ? '24h vol (main pool)' : '24h vol');
/** Signed dollar amount for PnL: compact above $1,000, otherwise the exact price format so tiny wallets stay readable. */
export const fmtSignedUsd = (v: number): Part[] => {
    const sign = v < 0 ? '−' : '+', a = Math.abs(v);
    return a >= 1000 ? [sign + fmtCompact(a)] : [sign, ...priceParts(a)];
};

export function nice(lo: number, hi: number, n: number) {
    const raw = (hi - lo) / Math.max(1, n);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / p;
    const step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
    const t: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) t.push(+v.toPrecision(12));
    return { t, step };
}

// ---------- time formatting (always UTC, so server and browser agree) ----------
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = (t: number) => new Date(t * 1000);
const p2 = (n: number) => String(n).padStart(2, '0');
export const fmtDay = (t: number) => `${MON[D(t).getUTCMonth()]} ${D(t).getUTCDate()}`;
export const fmtClock = (t: number) => `${p2(D(t).getUTCHours())}:${p2(D(t).getUTCMinutes())}`;
export const fmtStamp = (t: number) => `${fmtDay(t)}, ${fmtClock(t)} UTC`;
export const fmtSpan = (t0: number, t1: number) => {
    const y0 = D(t0).getUTCFullYear(), y1 = D(t1).getUTCFullYear();
    return y0 === y1 ? `${fmtDay(t0)} – ${fmtDay(t1)}, ${y1}` : `${fmtDay(t0)}, ${y0} – ${fmtDay(t1)}, ${y1}`;
};
export const RES_LABEL: Record<Resolution, string> = { '15m': '15-min', hour: 'hourly', '4h': '4-hour', day: 'daily' };
// A `called` anchor is the price remembered when the chart was shared (there is no "Call it" any more)
export const ANCHOR_LABEL: Record<AnchorKind, string> = { called: 'Shared', published: 'Published' };

const TICK_STEPS = [3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 2 * 86400, 7 * 86400, 14 * 86400];
/** Calendar-aligned axis ticks: fixed hour/day steps for short spans, month steps for long ones. */
export function timeTicks(t0: number, t1: number, max: number): { t: number; label: string }[] {
    const span = t1 - t0, step = TICK_STEPS.find(s => span / s <= max), out: { t: number; label: string }[] = [];
    if (step) {
        for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) out.push({ t, label: step < 86400 && D(t).getUTCHours() !== 0 ? `${p2(D(t).getUTCHours())}:00` : fmtDay(t) });
        return out;
    }
    const first = D(t0), months = [1, 2, 3, 6, 12].find(m => span / (30.4 * 86400 * m) <= max) ?? 12;
    const longSpan = span > 400 * 86400;
    for (let mi = first.getUTCFullYear() * 12 + first.getUTCMonth(); ; mi++) {
        if (mi % months) continue;
        const t = Date.UTC(Math.floor(mi / 12), mi % 12, 1) / 1000;
        if (t > t1) break;
        if (t >= t0) out.push({ t, label: MON[mi % 12] + (longSpan ? ` ’${p2(Math.floor(mi / 12) % 100)}` : '') });
    }
    return out;
}

// ---------- search helpers ----------
/** First index whose value is >= `t` in an ascending array (`length` if none). */
export const lowerBound = (ts: ArrayLike<number>, t: number) => {
    let lo = 0, hi = ts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] < t) lo = mid + 1; else hi = mid; }
    return lo;
};
/** Index of the value closest to `t` in an ascending array. */
export const nearest = (ts: ArrayLike<number>, t: number) => {
    const lo = Math.min(lowerBound(ts, t), ts.length - 1);
    return lo > 0 && t - ts[lo - 1] <= ts[lo] - t ? lo - 1 : lo;
};
/** Evenly strided indices (always including the last) so at most ~`max` points get drawn. */
export const thin = (n: number, max: number) => {
    const s = Math.max(1, Math.ceil(n / max)), out: number[] = [];
    for (let i = 0; i < n; i += s) out.push(i);
    if (out[out.length - 1] !== n - 1) out.push(n - 1);
    return out;
};

// ---------- model ----------
export type Line = {
    label: string;
    t: number[];
    c: number[];   // close price, USD
    y: number[];   // chart-space value: price for one series, % change since the line's first close for several
    base: number;
};
export type Mark = { t: number; v: number; price: number };
export type WalletSummary = { buys: number; sells: number; realized: number; unrealized: number; avgBuy: number };
export type Model = {
    spec: ChartSpec;
    data: ChartData;
    lines: Line[];
    pct: boolean;
    t0: number;
    t1: number;
    /** Average candle spacing of the primary series, seconds. */
    dt: number;
    anchor?: Mark & { kind: AnchorKind };
    events: (Mark & { label: string; short: string })[];
    /** One marker per (candle, side); `usd` is the summed trade size. */
    trades: (Mark & { kind: 'buy' | 'sell'; usd: number })[];
    wallet?: WalletSummary;
    avgBuy?: Mark;
    /** Chart-space value of a price on line `i`. */
    val: (i: number, price: number) => number;
};

const cache = new WeakMap<ChartData, Model>();

/**
 * Derives drawable geometry from a spec and its data. Events, the anchor and wallet trades are placed by
 * time and snapped to the nearest candle of the series they belong to.
 */
export function buildModel(spec: ChartSpec, data: ChartData): Model {
    const hit = cache.get(data);
    if (hit && hit.spec === spec) return hit;

    const lines: Line[] = data.series.map(s => {
        const c = s.candles.map(k => k[4]);
        return { label: s.label, t: s.candles.map(k => k[0]), c, y: c, base: c[0] };
    });
    const primary = lines[0];
    if (!primary || primary.t.length < 2) throw new RangeError('chart data needs at least 2 candles');
    const pct = lines.length > 1;
    if (pct) for (const l of lines) l.y = l.c.map(v => (v / l.base - 1) * 100);
    const val = (i: number, price: number) => pct ? (price / lines[i].base - 1) * 100 : price;

    const t0 = Math.min(...lines.map(l => l.t[0])), t1 = Math.max(...lines.map(l => l.t[l.t.length - 1]));
    const dt = (primary.t[primary.t.length - 1] - primary.t[0]) / (primary.t.length - 1);
    const inRange = (t: number) => t >= t0 - dt && t <= t1 + dt;
    const onLine = (i: number, t: number): Mark => { const j = nearest(lines[i].t, t); return { t: lines[i].t[j], v: lines[i].y[j], price: lines[i].c[j] }; };

    const events = data.events.filter(e => inRange(e.t)).sort((a, b) => a.t - b.t)
        .map(e => ({ ...onLine(0, e.t), label: e.label, short: e.short }));

    // One marker per (candle, side): hundreds of fills in one candle collapse into a single glyph
    const wi = Math.max(0, data.series.findIndex(s => s.address === spec.wallet?.token));
    const slot = new Map<number, number>(), trades: Model['trades'] = [];
    for (const tr of data.wallet?.trades ?? []) {
        if (!inRange(tr.t)) continue;
        const key = nearest(lines[wi].t, tr.t) * 2 + (tr.kind === 'buy' ? 0 : 1), at = slot.get(key);
        if (at === undefined) { slot.set(key, trades.length); trades.push({ ...onLine(wi, tr.t), kind: tr.kind, usd: tr.usd }); }
        else trades[at].usd += tr.usd;
    }
    const avg = data.wallet?.avg_buy_usd;

    const model: Model = {
        spec, data, lines, pct, t0, t1, dt, events, trades, val,
        anchor: data.anchor && { ...onLine(0, data.anchor.t), price: data.anchor.price, kind: data.anchor.kind },
        wallet: data.wallet && {
            buys: data.wallet.trades.filter(t => t.kind === 'buy').length, sells: data.wallet.trades.filter(t => t.kind === 'sell').length,
            realized: data.wallet.realized_pnl_usd, unrealized: data.wallet.unrealized_pnl_usd, avgBuy: data.wallet.avg_buy_usd,
        },
        avgBuy: avg && avg > 0 ? { t: t0, v: val(wi, avg), price: avg } : undefined,
    };
    cache.set(data, model);
    return model;
}

export type TradeMarker = { x: number; v: number; kind: 'buy' | 'sell'; usd: number; size: number };
/**
 * Draw-ready wallet markers. Same-side trades closer than `gap` px merge into one marker at their mean position,
 * so a burst of fills stays readable. Size runs from 6 to 11 px (at k=1) by sqrt of the summed USD size.
 */
export function clusterTrades(m: Model, xOf: (t: number) => number, gap: number): TradeMarker[] {
    const out: Omit<TradeMarker, 'size'>[] = [], open: Record<'buy' | 'sell', { x0: number; n: number; at: number } | undefined> = { buy: undefined, sell: undefined };
    for (const t of [...m.trades].sort((a, b) => a.t - b.t)) {
        const x = xOf(t.t), c = open[t.kind];
        if (c && x - c.x0 < gap) { const o = out[c.at]; o.v = (o.v * c.n + t.v) / (c.n + 1); o.usd += t.usd; c.n++; }
        else { open[t.kind] = { x0: x, n: 1, at: out.length }; out.push({ x, v: t.v, kind: t.kind, usd: t.usd }); }
    }
    const max = Math.max(...out.map(o => o.usd), 1e-12);
    return out.map(o => ({ ...o, size: 6 + 5 * Math.sqrt(o.usd / max) }));
}

/** Value range covering every line plus the reference lines, padded a little. */
export function domainOf(m: Model, visible: (line: number) => [number, number], pad = 0.06, refs = true): [number, number] {
    let lo = Infinity, hi = -Infinity;
    m.lines.forEach((l, i) => {
        const [a, b] = visible(i);
        for (let j = a; j <= b; j++) { if (l.y[j] < lo) lo = l.y[j]; if (l.y[j] > hi) hi = l.y[j]; }
    });
    if (refs) for (const ref of [m.anchor?.v, m.avgBuy?.v]) if (ref !== undefined) { lo = Math.min(lo, ref); hi = Math.max(hi, ref); }
    const p = (hi - lo) * pad || Math.abs(hi) * 0.01 || 1;
    return [lo - p, hi + p];
}

// ---------- hover ----------
export type Probe = { t: number; rows: { line: number; label: string; price: number; pct: number }[] };
/** What a tooltip shows at time `t`: each series at its nearest candle, change measured from the anchor (one series) or the series start (several). */
export function probe(m: Model, t: number): Probe {
    const t0 = m.lines[0].t[nearest(m.lines[0].t, t)];
    return {
        t: t0,
        rows: m.lines.map((l, i) => {
            const price = l.c[nearest(l.t, t0)], ref = !m.pct && m.anchor ? m.anchor.price : l.base;
            return { line: i, label: l.label, price, pct: (price / ref - 1) * 100 };
        }),
    };
}
