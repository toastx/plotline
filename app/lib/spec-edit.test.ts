import { expect, test } from 'vitest';
import type { ChartSpec } from '@plotline/types';
import { MAX_ASIDE, dataKey, daysAgo, describeToken, noteIndices, presetOf, setAside, setCandles } from './spec-edit.ts';

const spec: ChartSpec = { v: 1, variant: 'heat', title: 't', series: [], range: { from: '2026-09-01T00:00:00Z', to: null }, annotations: [], theme: { mode: 'dark', accent: '#4ADE80' }, aspect: '16:9' };

test('cosmetic edits never change the data key, so they never refetch', () => {
    const key = dataKey(spec);
    expect(dataKey({ ...spec, aside: 'note', aspect: '1:1', title: 'other', variant: 'report' })).toBe(key);
    expect(dataKey({ ...spec, range: { ...spec.range, from: '2026-09-02T00:00:00Z' } })).not.toBe(key);
});

test('a clicked pill maps back to the nearest annotation with its text, each used once', () => {
    const at = (h: number) => `2026-10-12T${String(h).padStart(2, '0')}:00:00Z`, t = (h: number) => Date.parse(at(h)) / 1000;
    const s = { ...spec, annotations: [{ at: at(2), label: 'Listing' }, { at: at(20), label: 'Listing' }, { at: at(9), label: 'Burn' }] };
    expect(noteIndices(s, [{ label: 'Listing', t: t(19) }, { label: 'Listing', t: t(3) }, { label: 'Burn', t: t(9) }])).toEqual([1, 0, 2]);
    expect(noteIndices(s, [{ label: 'Gone', t: t(1) }])).toEqual([]);
});

test('the candles toggle sets theme.kind, clears it again, and never refetches', () => {
    const on = setCandles(spec, true);
    expect(on.theme).toEqual({ ...spec.theme, kind: 'candles' });
    expect(dataKey(on)).toBe(dataKey(spec));
    expect(setCandles(on, false)).toEqual(spec);
    expect('kind' in setCandles(on, false).theme).toBe(false);
});

test('the note edit reaches the spec, stays cosmetic, and a blank note removes it', () => {
    const noted = setAside(spec, 'Coinbase listing pulled BONK ahead');
    expect(noted.aside).toBe('Coinbase listing pulled BONK ahead');
    expect(dataKey(noted)).toBe(dataKey(spec));
    expect(setAside(noted, 'Coinbase listing pulled BONK ahead!').aside).toBe('Coinbase listing pulled BONK ahead!');
    expect(setAside(noted, '   ')).toEqual(spec);
    expect('aside' in setAside(noted, '')).toBe(false);
});

test('a note longer than the input allows is cut to the limit', () => {
    expect(setAside(spec, 'x'.repeat(MAX_ASIDE + 40)).aside).toHaveLength(MAX_ASIDE);
});

test('presetOf names a live range that is a preset and nothing else', () => {
    expect(presetOf({ from: daysAgo(30), to: null })).toBe('30D');
    expect(presetOf({ from: daysAgo(365), to: null })).toBe('1Y');
    expect(presetOf({ from: daysAgo(45), to: null })).toBeUndefined();
    expect(presetOf({ from: daysAgo(30), to: '2026-12-01T00:00:00Z' })).toBeUndefined();
});

test('describeToken labels coins CEX, xStocks xStock and onchain tokens by network', () => {
    const base = { label: 'X', name: 'X', rank: 341 };
    expect(describeToken({ ...base, kind: 'coin', coingecko_id: 'bitcoin' })).toBe('CEX #341');
    expect(describeToken({ ...base, kind: 'coin', coingecko_id: 'tesla-xstock' })).toBe('xStock #341');
    expect(describeToken({ ...base, kind: 'onchain', network: 'solana' })).toBe('solana #341');
});
