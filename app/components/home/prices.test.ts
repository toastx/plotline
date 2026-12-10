import { describe, expect, it } from 'vitest';
import type { AssetClass } from '@plotline/types';
import { badgeOf, cardsOf, formatChange, formatPrice, sparklinePath, splitRows } from './prices';

describe('formatPrice', () => {
    it.each<[number, AssetClass, string]>([
        [97412.4, 'crypto', '$97,412'],
        [2684.2, 'commodity', '$2,684'],
        [341.2, 'stock', '$341.20'],
        [214.554, 'crypto', '$214.55'],
        [31.4, 'commodity', '$31.40'],
        [0.0000214, 'crypto', '$0.0000214'],
        [0.57, 'crypto', '$0.570'],
        [1.0842, 'forex', '1.0842'],
        [0.6624, 'forex', '0.6624'],
        [151.32, 'forex', '151.32'],
        [0.00620107, 'forex', '0.006201'],
    ])('%s (%s) -> %s', (price, cls, text) => expect(formatPrice(price, cls)).toBe(text));

    it('never prints a made-up number for a bad price', () => {
        expect(formatPrice(0, 'crypto')).toBe('—');
        expect(formatPrice(NaN, 'forex')).toBe('—');
    });
});

describe('formatChange', () => {
    it('signs gains and keeps one decimal', () => {
        expect(formatChange(1.234)).toBe('+1.2%');
        expect(formatChange(-0.84)).toBe('-0.8%');
        expect(formatChange(0)).toBe('+0.0%');
    });
});

describe('splitRows', () => {
    const cards = (n: number) => Array.from({ length: n }, (_, i) => i);
    it('gives the first row the extra card when the count is odd', () => {
        const [a, b] = splitRows(cards(19));
        expect([a.length, b.length]).toEqual([10, 9]);
        expect(a[0]).toBe(0);
        expect(b[0]).toBe(10);
    });
    it('splits evenly and survives tiny inputs', () => {
        expect(splitRows(cards(20)).map(r => r.length)).toEqual([10, 10]);
        expect(splitRows(cards(1))).toEqual([[0], []]);
        expect(splitRows([])).toEqual([[], []]);
    });
});

describe('sparklinePath', () => {
    it('spans the box with the minimum at the bottom', () => {
        expect(sparklinePath([1, 3, 2], 100, 10)).toBe('M0.0 10.0 L50.0 0.0 L100.0 5.0');
    });
    it('draws a flat line mid-box rather than dividing by zero, and nothing for one point', () => {
        expect(sparklinePath([5, 5], 100, 10)).toBe('M0.0 10.0 L100.0 10.0');
        expect(sparklinePath([5])).toBe('');
    });
});

describe('cardsOf', () => {
    const last = [{ symbol: 'BTC', class: 'crypto' as const, price: 1, change_24h_pct: 0, sparkline: [], logo_url: null, updated_at: '' }];
    it('keeps the last good cards through an error and has none before the first success', () => {
        expect(cardsOf({ status: 'loading' })).toEqual([]);
        expect(cardsOf({ status: 'ready', prices: last })).toBe(last);
        expect(cardsOf({ status: 'error', message: 'x', last })).toBe(last);
        expect(cardsOf({ status: 'error', message: 'x', last: [] })).toEqual([]);
    });
});

describe('badgeOf', () => {
    const btc = { symbol: 'BTC', logo_url: 'https://img.example/btc.png' };
    it('shows the logo when there is one', () => expect(badgeOf(btc, false)).toEqual({ kind: 'logo', src: btc.logo_url }));
    it('falls back to the first letter without a logo or after the image fails', () => {
        expect(badgeOf({ symbol: 'EUR/USD', logo_url: null }, false)).toEqual({ kind: 'letter', letter: 'E' });
        expect(badgeOf(btc, true)).toEqual({ kind: 'letter', letter: 'B' });
    });
});
