import type { SeriesClass, SeriesStats } from '@plotline/types';

/** One stat tile: a label, metadata for adding as a pane/tooltip, and one row per token (a lone row has no symbol). */
export type Tile = { key: StatKey; label: string; query: string; info: string; rows: { symbol?: string; value: string }[] };

/** The request for the strip: loading until the first answer for the chart's data key, then ready or error. */
export type StatsState = { status: 'loading' } | { status: 'ready'; series: SeriesStats[] } | { status: 'error' };

export type StatKey = 'volume_24h' | 'holders' | 'txns_24h' | 'market_cap';
// Memecoin volume is DEX-only (all pools of the token), so the label never claims to be an aggregate
const META: Record<StatKey, { label: string; query: string; info: string }> = {
    volume_24h: { label: 'Volume · 24h', query: 'volume', info: 'Spot trading volume over the last 24 hours.' },
    holders: { label: 'Holders', query: 'holders', info: 'Wallets currently holding a non-zero balance.' },
    txns_24h: { label: 'Txns · 24h', query: 'transactions', info: 'On-chain swaps across top pools in the last 24 hours.' },
    market_cap: { label: 'Market cap', query: 'market cap', info: 'Circulating supply multiplied by current price.' },
};
/** Tiles per class of the first series. No P/E: there is no data source for it. */
const TILE_SET = {
    memecoin: ['volume_24h', 'holders', 'txns_24h', 'market_cap'],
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
    return TILE_SET[series[0].class].map(key => ({ key, ...META[key], rows: series.map(s => ({ symbol: s.label, value: formatStat(s[key], USD.has(key)) })) }));
}
