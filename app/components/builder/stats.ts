import type { ChartData, ChartSpec, SeriesClass, SeriesStats } from '@plotline/types';
import { fmtDay, fmtPct } from '../../lib/charts/model';
import { rangeLabel } from '../../lib/spec-edit';

/** One stat tile: a label and one row per token (a lone row has no symbol). */
export type Tile = { label: string; rows: { symbol?: string; value: string }[] };

/** The request for the strip: loading until the first answer for the chart's data key, then ready or error. */
export type StatsState = { status: 'loading' } | { status: 'ready'; series: SeriesStats[] } | { status: 'error' };

type StatKey = 'volume_24h' | 'holders' | 'txns_24h' | 'market_cap';
// Memecoin volume is DEX-only (all pools of the token), so the label never claims to be an aggregate
const LABELS: Record<StatKey, string> = { volume_24h: 'Volume · 24h', holders: 'Holders', txns_24h: 'Txns · 24h', market_cap: 'Market cap' };
/** Tiles per class of the first series. No P/E: there is no data source for it. */
export const TILE_SET = {
    memecoin: ['volume_24h', 'holders', 'txns_24h'],
    stock: ['volume_24h', 'market_cap'],
    crypto: ['volume_24h', 'market_cap'],
} as const satisfies Record<SeriesClass, readonly StatKey[]>;
const USD: ReadonlySet<StatKey> = new Set(['volume_24h', 'market_cap']);

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumSignificantDigits: 3 });

/** `$284M`, `1.02M`, `182k`, `$2.31B`. No data (null) is an em dash, never 0. */
export const formatStat = (value: number | null, usd: boolean) => (value === null ? '—' : (usd ? compactUsd : compact).format(value).replace('K', 'k'));

/** The tiles for the series, picked by the first series' class; every tile has a row for every series. */
export function statTiles(series: readonly SeriesStats[]): Tile[] {
    if (!series.length) return [];
    return TILE_SET[series[0].class].map(key => ({ label: LABELS[key], rows: series.map(s => ({ symbol: s.label, value: formatStat(s[key], USD.has(key)) })) }));
}

/** The small tile set for forex: the range and the change over it, both from the loaded chart (nothing from the stats endpoint). */
export function forexTiles(spec: ChartSpec, data: ChartData): Tile[] {
    return [
        { label: 'Range', rows: [{ value: rangeLabel(spec.range, fmtDay) }] },
        { label: 'Change', rows: data.series.map(s => ({ symbol: s.label, value: s.candles.length > 1 ? fmtPct((s.candles[s.candles.length - 1][4] / s.candles[0][4] - 1) * 100) : '—' })) },
    ];
}
