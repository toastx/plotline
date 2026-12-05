// Run with `npm test` (Node's built-in runner; no extra dependencies).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel, clusterTrades, fmtPrice, fmtSignedUsd, nearest, partsText, priceParts, timeTicks } from './model.ts';

const day = 86400, t0 = Date.UTC(2026, 8, 1) / 1000;
const candles = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => [t0 + i * day, f(i), f(i), f(i), f(i), 1] as [number, number, number, number, number, number]);
const spec = { v: 1, variant: 'heat', title: 't', series: [], range: { from: '', to: null }, annotations: [], theme: { mode: 'dark', accent: '#4ADE80' }, wallet: { address: 'w', token: 'A' } } as never;

test('nearest snaps to the closest candle', () => {
    const ts = [0, 10, 20];
    assert.equal(nearest(ts, 4), 0);
    assert.equal(nearest(ts, 6), 1);
    assert.equal(nearest(ts, 99), 2);
    assert.equal(nearest(ts, -5), 0);
});

test('sub-cent prices compress the leading zeros', () => {
    assert.equal(fmtPrice(0.0000101), '$0.0₄101');
    assert.deepEqual(priceParts(0.0000101), ['$0.0', { sub: '4' }, '101']);
    assert.equal(fmtPrice(0.00341), '$0.00341');
    assert.equal(fmtPrice(1234.5), '$1,234.50');
});

test('time ticks are calendar aligned', () => {
    const ticks = timeTicks(t0, t0 + 90 * day, 8);
    assert.ok(ticks.length >= 2 && ticks.length <= 8);
    ticks.forEach(k => assert.equal((k.t - t0) % day, 0));
});

test('events and trades snap to candles, out-of-range ones are dropped, same-candle trades collapse', () => {
    const data = {
        resolution: 'day', generated_at: 0, stats: { last: 1, change_pct: 0, since_anchor_pct: null, volume_24h: 0 },
        series: [{ label: 'A', address: 'A', candles: candles(10, i => 1 + i) }, { label: 'B', candles: candles(10, i => 2 + i).map(c => [c[0], c[1], c[2], c[3], c[4], 0] as typeof c) }],
        anchor: { t: t0 + 2 * day, price: 3, kind: 'called' },
        events: [{ t: t0 + 3 * day + 5000, label: 'in', short: 'in' }, { t: t0 + 99 * day, label: 'out', short: 'out' }],
        wallet: { avg_buy_usd: 4, realized_pnl_usd: 0, unrealized_pnl_usd: 0, trades: [
            { t: t0 + 5 * day + 10, kind: 'buy', price_usd: 6, amount: 1, usd: 1, tx: 'a' },
            { t: t0 + 5 * day + 20, kind: 'buy', price_usd: 6, amount: 1, usd: 1, tx: 'b' },
            { t: t0 + 5 * day + 30, kind: 'sell', price_usd: 6, amount: 1, usd: 1, tx: 'c' },
        ] },
    } as never;
    const m = buildModel(spec, data);
    assert.equal(m.pct, true);                       // two series compare as % change
    assert.equal(m.events.length, 1);
    assert.equal(m.events[0].t, t0 + 3 * day);       // snapped to the candle
    assert.equal(m.trades.length, 2);                // 2 buys -> 1 marker, 1 sell -> 1 marker
    assert.equal(m.trades.find(t => t.kind === 'buy')?.usd, 2); // summed size
    assert.deepEqual([m.wallet?.buys, m.wallet?.sells], [2, 1]);
    // 1px per candle: the buy and the sell are far apart as separate sides, never merged across sides
    assert.equal(clusterTrades(m, t => (t - t0) / day, 10).length, 2);
    assert.equal(m.anchor?.v, (3 / 1 - 1) * 100);    // anchor in chart space (% since the series start)
});

test('signed USD keeps tiny wallets readable', () => {
    assert.equal(partsText(fmtSignedUsd(-0.0077)), '−$0.00770');
    assert.equal(partsText(fmtSignedUsd(12.5)), '+$12.50');
    assert.equal(partsText(fmtSignedUsd(-2500)), '−$2.5K');
});

test('bursts of same-side trades merge into one sized marker', () => {
    const data = {
        resolution: 'hour', generated_at: 0, stats: { last: 1, change_pct: 0, since_anchor_pct: null, volume_24h: 0 },
        series: [{ label: 'A', address: 'A', candles: candles(48, i => 1 + i) }], events: [],
        wallet: { avg_buy_usd: 0, realized_pnl_usd: 0, unrealized_pnl_usd: 0, trades: [
            ...Array.from({ length: 6 }, (_, i) => ({ t: t0 + (10 + i) * day, kind: 'buy', price_usd: 1, amount: 1, usd: 2, tx: 'x' })),
            { t: t0 + 40 * day, kind: 'buy', price_usd: 1, amount: 1, usd: 1, tx: 'y' },
        ] },
    } as never;
    const marks = clusterTrades(buildModel(spec, data), t => (t - t0) / day, 10);
    assert.equal(marks.length, 2);                       // days 10..15 within 10px of each other, day 40 apart
    assert.equal(marks[0].usd, 12);
    assert.ok(marks[0].size > marks[1].size && marks[0].size <= 11 && marks[1].size >= 6);
});
