import type { AssetClass, AssetPrice } from '@plotline/types';

/** Card label and badge tint per asset class. */
export const CLASSES: Record<AssetClass, { label: string; tint: string }> = {
    crypto: { label: 'Crypto', tint: '#DFE3FE' },
    stock: { label: 'xStock', tint: '#F5F2FF' },
    etf: { label: 'ETF', tint: '#E3E6F5' },
    commodity: { label: 'Commodity', tint: '#FFE7CC' },
    forex: { label: 'Forex', tint: '#F1F2F6' },
};

const usd = (digits: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });
const USD_WHOLE = usd(0);
const USD_CENTS = usd(2);

/**
 * `$97,412`, `$341.20`, forex quotes as bare rates (`1.0842`, `151.32` from 100 up, `0.006201` under 0.1) and prices under $1 with
 * three significant digits (`$0.0000214`).
 */
export function formatPrice(price: number, cls: AssetClass): string {
    if (!(price > 0)) return '—';
    if (cls === 'forex') return price.toFixed(price >= 100 ? 2 : price >= 0.1 ? 4 : 6);
    if (price >= 1000) return USD_WHOLE.format(price);
    if (price >= 1) return USD_CENTS.format(price);
    return usd(Math.ceil(-Math.log10(price)) + 2).format(price);
}

/** What fills a card's badge circle: the asset's logo, or its first letter when it has none or the image failed to load. */
export type Badge = { kind: 'logo'; src: string } | { kind: 'letter'; letter: string };
export const badgeOf = ({ symbol, logo_url }: Pick<AssetPrice, 'symbol' | 'logo_url'>, failed: boolean): Badge =>
    logo_url && !failed ? { kind: 'logo', src: logo_url } : { kind: 'letter', letter: symbol[0] };

/** `+1.2%` / `-0.8%`, one decimal. */
export const formatChange = (pct: number) => `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;

/** SVG path through `values` (oldest first) scaled to fill a `width` x `height` box. Empty for fewer than two points. */
export function sparklinePath(values: readonly number[], width = 224, height = 48): string {
    if (values.length < 2) return '';
    const lo = Math.min(...values), span = Math.max(...values) - lo || 1;
    return values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * width).toFixed(1)} ${(height - ((v - lo) / span) * height).toFixed(1)}`).join(' ');
}

/** The two marquee rows: the first half of the cards (the larger one when the count is odd), then the rest. */
export function splitRows<T>(cards: readonly T[]): [T[], T[]] {
    const half = Math.ceil(cards.length / 2);
    return [cards.slice(0, half), cards.slice(half)];
}

/** Outcome of the latest prices request. An error keeps the last good cards so the page never goes blank. */
export type PricesState =
    | { status: 'loading' }
    | { status: 'ready'; prices: AssetPrice[] }
    | { status: 'error'; message: string; last: AssetPrice[] };

/** The cards to draw for a fetch state: the latest good data, or none (the skeletons) before the first success. */
export const cardsOf = (s: PricesState): AssetPrice[] => (s.status === 'ready' ? s.prices : s.status === 'error' ? s.last : []);
