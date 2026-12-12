import { describe, expect, test } from 'vitest';
import type { ChartData, ChartSpec, SeriesClass, SeriesStats } from '@plotline/types';
import { statsKey } from '../../lib/spec-edit';
import { forexTiles, formatStat, statTiles } from './stats';

const stat = (label: string, cls: SeriesClass, over: Partial<SeriesStats> = {}): SeriesStats => ({ label, class: cls, volume_24h: null, holders: null, txns_24h: null, market_cap: null, ...over });
const labels = (series: SeriesStats[]) => statTiles(series).map(t => t.label);

describe('tile set', () => {
    test('memecoin: volume, holders, txns', () => expect(labels([stat('BONK', 'memecoin')])).toEqual(['Volume · 24h', 'Holders', 'Txns · 24h']));
    test('stock and crypto: volume and market cap, no P/E', () => {
        expect(labels([stat('TSLAx', 'stock')])).toEqual(['Volume · 24h', 'Market cap']);
        expect(labels([stat('BTC', 'crypto')])).toEqual(['Volume · 24h', 'Market cap']);
    });
    test('comes from the first series and has a row per series', () => {
        const tiles = statTiles([stat('BONK', 'memecoin', { volume_24h: 284e6 }), stat('WIF', 'memecoin', { volume_24h: 128e6 })]);
        expect(tiles[0].rows).toEqual([{ symbol: 'BONK', value: '$284M' }, { symbol: 'WIF', value: '$128M' }]);
        expect(statTiles([stat('BTC', 'crypto'), stat('BONK', 'memecoin')]).map(t => t.label)).toEqual(['Volume · 24h', 'Market cap']);
        expect(statTiles([])).toEqual([]);
    });
    test('memecoin volume is not labelled as an aggregate', () => expect(labels([stat('BONK', 'memecoin')])[0]).not.toMatch(/total|aggregate|all/i));
});

describe('formatStat', () => {
    test.each<[number, boolean, string]>([
        [284e6, true, '$284M'], [1.02e6, false, '1.02M'], [182e3, false, '182k'], [2.31e9, true, '$2.31B'],
        [96.4e3, false, '96.4k'], [999.6e3, false, '1M'], [420, false, '420'], [3.4e12, true, '$3.4T'],
    ])('%s (usd %s) -> %s', (v, usd, text) => expect(formatStat(v, usd)).toBe(text));
});

describe('null means no data', () => {
    test('renders an em dash, never 0', () => {
        expect(formatStat(null, true)).toBe('—');
        expect(formatStat(null, false)).toBe('—');
        const [volume, mcap] = statTiles([stat('TSLAx', 'stock', { volume_24h: 5e6 })]);
        expect(volume.rows[0].value).toBe('$5M');
        expect(mcap.rows[0].value).toBe('—');
    });
});

describe('forexTiles', () => {
    const spec = { v: 1, variant: 'heat', title: 't', series: [], range: { from: '2026-10-03T00:00:00Z', to: '2026-11-14T00:00:00Z' }, annotations: [], theme: { mode: 'dark', accent: '#758BFD' }, aspect: '16:9' } as ChartSpec;
    const data = { series: [{ label: 'EUR/USD', candles: [[0, 1, 1, 1, 1.0], [1, 1, 1, 1, 1.05]] }, { label: 'USD/JPY', candles: [[0, 1, 1, 1, 100]] }] } as unknown as ChartData;
    test('range and change come from the chart, with a dash where a series has too few candles', () => {
        expect(forexTiles(spec, data)).toEqual([
            { label: 'Range', rows: [{ value: 'Oct 3 – Nov 14' }] },
            { label: 'Change', rows: [{ symbol: 'EUR/USD', value: '+5.0%' }, { symbol: 'USD/JPY', value: '—' }] },
        ]);
    });
});

describe('statsKey', () => {
    const base = { v: 1, variant: 'heat', title: 't', series: [{ kind: 'coin', id: 'bitcoin', label: 'BTC' }], range: { from: '2026-10-03T00:00:00Z', to: null }, annotations: [], theme: { mode: 'dark', accent: '#758BFD' }, aspect: '16:9' } as ChartSpec;
    test('follows series and range, not cosmetic or annotation edits', () => {
        const key = statsKey(base);
        expect(statsKey({ ...base, title: 'x', aside: 'n', variant: 'report', aspect: '1:1', annotations: [{ at: '2026-10-05T00:00:00Z', label: 'a' }] })).toBe(key);
        expect(statsKey({ ...base, range: { from: '2026-10-04T00:00:00Z', to: null } })).not.toBe(key);
        expect(statsKey({ ...base, series: [{ kind: 'coin', id: 'ethereum', label: 'ETH' }] })).not.toBe(key);
    });
});
