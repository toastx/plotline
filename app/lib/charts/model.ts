// Everything the canvas chart and the static SVG renderer share: number + time formatting,
// and `buildModel`, which turns (ChartSpec, ChartData) into time-placed, theme-independent geometry inputs.
// Only type imports from the generated contract, so this file also runs untransformed in the tests.
import type { AnchorKind, Candle, ChartData, ChartKind, ChartSpec } from '@plotline/types';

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
/** Signed dollar amount for PnL: compact above $1,000, otherwise the exact price format so tiny wallets stay readable. */
export const fmtSignedUsd = (v: number): Part[] => {
    const sign = v < 0 ? '−' : '+', a = Math.abs(v);
    return a >= 1000 ? [sign + '$' + compact(a)] : [sign, ...priceParts(a)];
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
// `spec.theme.kind` picks the drawing; absent means `pct` for several series, `area` for one. `candles` draws the first series only.
export const assertNever = (x: never): never => { throw new Error(`unhandled chart kind: ${String(x)}`); };

export type Line = {
    label: string;
    /** CoinGecko logo URL, when the API found one. */
    image?: string;
    t: number[];
    c: number[];   // close price, USD
    y: number[];   // chart-space value: price for one series, % change since the line's first close for several
    base: number;
    ohlc: Candle[];
};
export type Mark = { t: number; v: number; price: number };
export type WalletSummary = { buys: number; sells: number; realized: number; unrealized: number; avgBuy: number };
export type Model = {
    spec: ChartSpec;
    data: ChartData;
    kind: ChartKind;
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
        return { label: s.label, image: s.image, t: s.candles.map(k => k[0]), c, y: c, base: c[0], ohlc: s.candles };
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
        spec, data, lines, pct, t0, t1, dt, events, trades, val, kind: spec.theme.kind ?? (pct ? 'pct' : 'area'),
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
