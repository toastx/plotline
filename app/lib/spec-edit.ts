// Spec editing helpers shared by the builder chips: dates, limits mirrored from the Rust validation, series identity.
import type { ChartSpec, SeriesSpec, ThemeMode, TokenResult, Variant } from '@plotline/types';

// `satisfies` fails to compile when a variant or theme is added to the generated types and not named here
export const VARIANT_NAMES = { heat: 'Heat', hairline: 'Hairline', report: 'Report', layers: 'Layers', curve: 'Curve', bench: 'Bench' } satisfies Record<Variant, string>;
export const THEME_NAMES = { dark: 'Dark', light: 'Light', ink: 'Ink', orange: 'Orange' } satisfies Record<ThemeMode, string>;

export const MAX_SERIES = 3;
export const MAX_ANNOTATIONS = 20;
export const MAX_TEXT = 120;
export const MAX_ASIDE = 500;
const MAX_RANGE_MS = 730 * 864e5;
export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; // Solana address

/** A search result as a spec series: onchain tokens by mint, CEX coins by CoinGecko id. */
export function seriesFrom(t: TokenResult): SeriesSpec | undefined {
    if (t.kind === 'onchain' && t.address) return { kind: 'onchain', network: t.network ?? 'solana', address: t.address, label: t.label };
    if (t.kind === 'coin' && t.coingecko_id) return { kind: 'coin', id: t.coingecko_id, label: t.label };
    return undefined;
}
/** What tells apart tokens that share a label: the network (CEX for coins, xStock for tokenised stocks) and the CoinGecko rank, e.g. "solana #167". */
export const describeToken = (t: TokenResult) => [t.kind === 'coin' ? (t.coingecko_id?.includes('-xstock') ? 'xStock' : 'CEX') : t.network, t.rank ? `#${t.rank}` : undefined].filter(Boolean).join(' ');
export const seriesKey = (s: SeriesSpec) => (s.kind === 'onchain' ? s.address : s.id);
export const sameSeries = (a: SeriesSpec, b: SeriesSpec) => a.kind === b.kind && seriesKey(a) === seriesKey(b);

// The spec stores ISO-8601 UTC; <input type="date"|"datetime-local"> hold the first 10 / 16 characters
export const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + ':00Z';
export const midpoint = (r: ChartSpec['range']) => iso((Date.parse(r.from) + (r.to ? Date.parse(r.to) : Date.now())) / 2);
export const daysAgo = (n: number) => iso(Date.now() - n * 864e5).slice(0, 10) + 'T00:00:00Z';
export const without = <K extends keyof ChartSpec>(s: ChartSpec, k: K): ChartSpec => { const c = { ...s }; delete c[k]; return c; };

/** Turns the candle chart on or off. Off removes `theme.kind`, so the chart falls back to its default by series count. */
export const setCandles = (s: ChartSpec, on: boolean): ChartSpec => {
    const theme = { ...s.theme };
    delete theme.kind;
    return { ...s, theme: on ? { ...theme, kind: 'candles' } : theme };
};

/** Keep a range within the 730-day cap by moving the end that was not just edited (a live range always moves `from`). */
export function fitRange(r: ChartSpec['range'], edited: 'from' | 'to'): ChartSpec['range'] {
    const from = Date.parse(r.from), to = r.to ? Date.parse(r.to) : Date.now();
    if (to - from <= MAX_RANGE_MS) return r;
    if (edited === 'from' && r.to) return { from: r.from, to: iso(from + MAX_RANGE_MS) };
    return { from: iso(to - MAX_RANGE_MS).slice(0, 10) + 'T00:00:00Z', to: r.to };
}

/** The note under the chart title. Blank removes it; longer than the input allows is cut. Cosmetic: never refetches. */
export const setAside = (s: ChartSpec, value: string): ChartSpec => (value.trim() ? { ...s, aside: value.slice(0, MAX_ASIDE) } : without(s, 'aside'));

/** Days behind each live range preset of the range picker. */
export const PRESET_DAYS = { '7D': 7, '30D': 30, '90D': 90, '1Y': 365, '2Y': 730 } as const;
export type PresetKey = keyof typeof PRESET_DAYS;
/** The preset a live range is (within a day), or undefined for a custom or closed range. */
export const presetOf = (r: ChartSpec['range']): PresetKey | undefined => {
    if (r.to) return undefined;
    const days = Math.round((Date.now() - Date.parse(r.from)) / 864e5);
    return (Object.keys(PRESET_DAYS) as PresetKey[]).find(k => Math.abs(PRESET_DAYS[k] - days) <= 1);
};

/** Annotations without a label are still being typed, so they stay local until named. */
export const requestSpec = (s: ChartSpec): ChartSpec => ({ ...s, annotations: s.annotations.filter(a => a.label.trim()) });
/** What the stats follow: the series and the range. Annotations, anchor, wallet and everything cosmetic change nothing. */
export const statsKey = (s: ChartSpec) => JSON.stringify([s.series, s.range]);
/** What the server computes from: cosmetic fields (variant, aspect, theme, title, aside) need no round trip. */
export const dataKey = (s: ChartSpec) => { const r = requestSpec(s); return JSON.stringify([r.series, r.range, r.anchor, r.annotations, r.wallet]); };

/** "Last 90 days" for a live range whose start is a round number of days ago, else "Oct 3 – Live" / "Oct 3 – Nov 14". */
export function rangeLabel(r: ChartSpec['range'], fmtDay: (t: number) => string): string {
    const from = Date.parse(r.from);
    if (r.to) return `${fmtDay(from / 1000)} – ${fmtDay(Date.parse(r.to) / 1000)}`;
    const days = Math.round((Date.now() - from) / 864e5);
    const near = [7, 30, 90, 365, 730].find(d => Math.abs(d - days) <= 1);
    return near ? (near === 365 ? 'Last year' : near === 730 ? 'Last 2 years' : `Last ${near} days`) : `${fmtDay(from / 1000)} – Live`;
}

/**
 * Which `spec.annotations` the chart means by the notes it reports (their text and the candle time they sit on):
 * for each, the closest annotation with that text, every annotation used once.
 */
export function noteIndices(spec: ChartSpec, notes: { label: string; t: number }[]): number[] {
    const used = new Set<number>(), gap = (i: number, t: number) => Math.abs(Date.parse(spec.annotations[i].at) / 1000 - t), out: number[] = [];
    for (const n of notes) {
        let best = -1;
        spec.annotations.forEach((a, i) => { if (a.label === n.label && !used.has(i) && (best < 0 || gap(i, n.t) < gap(best, n.t))) best = i; });
        if (best >= 0) { used.add(best); out.push(best); }
    }
    return out;
}
