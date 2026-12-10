// Run with `npm test`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildModel } from './model.ts';
import { geometry, hoverAt, overlays, rangeFrom, resolveSeriesColors, resolveSeriesStyles, timeAt, tooltipPos, visibleRanges, windowLines } from './plotline.ts';

const day = 86400, t0 = Date.UTC(2026, 8, 1) / 1000;
const candles = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => [t0 + i * day, f(i), f(i), f(i), f(i), 1] as [number, number, number, number, number, number]);
const spec = { v: 1, variant: 'heat', title: 't', series: [], range: { from: '', to: null }, annotations: [], theme: { mode: 'light', accent: '#4ADE80' } } as never;
const data = {
    resolution: 'day', generated_at: 0, events: [], stats: { last: 1, change_pct: 0, since_anchor_pct: null, volume_24h: 0 },
    series: [{ label: 'A', candles: candles(30, i => 1 + i * 0.1) }, { label: 'B', candles: candles(30, i => 2 - i * 0.01) }],
} as never;

test('series are rebased to % change from the first close in the window', () => {
    const m = buildModel(spec, data);
    const all = windowLines(m, m.t0);
    assert.equal(all[0].color, '#758BFD');
    assert.equal(all[1].color, '#FF8600');
    assert.equal(all[0].line, 'solid');
    assert.equal(all[1].line, 'dotted');
    assert.deepEqual(resolveSeriesColors('#FF8600'), ['#FF8600', '#758BFD', 'var(--accent-ink)']);
    assert.deepEqual(resolveSeriesColors('#4CE0B3'), ['#4CE0B3', '#758BFD', '#FF8600', 'var(--accent-ink)']);
    assert.deepEqual(resolveSeriesStyles({
        mode: 'dark',
        accent: '#4CE0B3',
        series: [{ color: '#4CE0B3', line: 'dotted' }, { color: '#FF6B8E', line: 'solid' }],
    }, 2), [{ color: '#4CE0B3', line: 'dotted' }, { color: '#FF6B8E', line: 'solid' }]);
    assert.equal(all[0].pct[0], 0);
    assert.ok(Math.abs(all[0].change - 290) < 1e-9);
    const late = windowLines(m, t0 + 20 * day);
    assert.equal(late[0].t[0], t0 + 20 * day);
    assert.equal(late[0].pct[0], 0);
    assert.equal(late[0].price.strong + late[0].price.tail, '$3.90');
});

test('geometry keeps every line inside the plot and labels the zero line', () => {
    const m = buildModel(spec, data), lines = windowLines(m, m.t0);
    const g = geometry(lines, m.t0, m.t1, 800, 360);
    for (const p of lines) for (const v of p.pct) { const y = g.y(v); assert.ok(y >= g.top && y <= g.bottom, `y=${y}`); }
    assert.ok(g.yTicks.some(k => k.label === '0%'));
    assert.equal(g.x(m.t0), g.l);
    assert.equal(g.x(m.t1), g.r);
    assert.ok(g.stems.length > 8 && g.stems.length <= (g.r - g.l) / 3);
});

// 30 daily candles over an 800px plot: ~25px per day
const world = (extra: Record<string, unknown>) => {
    const m = buildModel({ ...(spec as object), wallet: { address: 'w', token: 'A' } } as never, {
        ...(data as object), series: [{ label: 'A', address: 'A', candles: candles(30, i => 1 + i * 0.1) }, { label: 'B', candles: candles(30, i => 2 - i * 0.01) }], ...extra,
    } as never);
    const lines = windowLines(m, m.t0), g = geometry(lines, m.t0, m.t1, 800, 360);
    return { m, lines, g };
};
const trade = (d: number, kind: string) => ({ t: t0 + d * day + 100, kind, price_usd: 1 + d * 0.1, amount: 1, usd: 2, tx: 'x' });

test('the shared label sits right of the anchor, flips left at the right edge, and drops the badge when there is no room', () => {
    const early = world({ anchor: { t: t0 + 2 * day, price: 1.2, kind: 'called' } });
    const a = overlays(early.m, early.lines, early.g).anchor;
    assert.ok(a && !a.flip && a.labelX > a.x);
    assert.equal(a.label, 'Shared · Sep 3');
    assert.ok(a.since && a.since.up);

    const late = world({ anchor: { t: t0 + 27 * day, price: 3.5, kind: 'published' } });
    const b = overlays(late.m, late.lines, late.g).anchor;
    assert.ok(b && b.flip && b.labelX < b.x);
    assert.equal(b.label, 'Published · Sep 28');
    assert.equal(b.since, undefined);
});

test('event pills fall back to the short label, then to a bare pin', () => {
    const at = (d: number) => ({ t: t0 + d * day, label: 'Mainnet launch', short: 'Demo' });
    const far = world({ events: [at(5), at(20)] });
    assert.deepEqual(overlays(far.m, far.lines, far.g).events.map(e => e.pill?.text), ['Mainnet launch', 'Mainnet launch']);
    const near = world({ events: [at(8), at(13)] });
    assert.deepEqual(overlays(near.m, near.lines, near.g).events.map(e => e.pill?.text), ['Mainnet launch', 'Demo']);
    const stacked = world({ events: [at(8), at(9)] });
    const ev = overlays(stacked.m, stacked.lines, stacked.g).events;
    assert.equal(ev[0].pill?.text, 'Mainnet launch');
    assert.equal(ev[1].pill, undefined);
});

test('wallet trades merge per side within the gap, never across sides, and avg buy is placed', () => {
    const wallet = { trades: [trade(10, 'buy'), trade(11, 'buy'), trade(11, 'sell'), trade(25, 'buy')], avg_buy_usd: 2, realized_pnl_usd: 0, unrealized_pnl_usd: 0 };
    const w = world({ wallet });
    assert.equal(overlays(w.m, w.lines, w.g, 14).trades.length, 4);      // ~25px apart: no merge
    const merged = overlays(w.m, w.lines, w.g, 30).trades;
    assert.equal(merged.length, 3);                                       // the two buys merge, the sell stays
    assert.deepEqual(merged.map(t => t.kind).sort(), ['buy', 'buy', 'sell']);
    const avg = overlays(w.m, w.lines, w.g).avg;
    assert.ok(avg && avg.label.startsWith('Avg buy $2') && avg.y > w.g.top && avg.y < w.g.bottom);
});

test('toolbar ranges hide what the data cannot fill and window from the end', () => {
    const { m } = world({});                       // 29 days of daily candles
    assert.deepEqual(visibleRanges(m), ['7D', 'ALL']);   // 1D has one candle, 1M and longer exceed the data
    assert.equal(rangeFrom(m, 'ALL'), m.t0);
    assert.equal(rangeFrom(m, '7D'), m.t1 - 7 * day);
    assert.equal(rangeFrom(m, '1Y'), m.t0);        // never before the loaded data
});

test('hover snaps to the nearest series-1 candle and reports one % per series', () => {
    const { m, lines, g } = world({});
    const px = g.x(t0 + 10 * day) + 3, t = timeAt(g, m.t0, m.t1, px);
    assert.ok(t !== null);
    const h = hoverAt(lines, g, t as number);
    assert.equal(h.t, t0 + 10 * day);
    assert.equal(h.date, 'Fri, Sep 11, 2026');
    assert.deepEqual(h.rows.map(r => r.label), ['A', 'B']);
    assert.equal(h.rows[0].value, '+100.0%');      // 1.0 -> 2.0
    assert.equal(h.rows[1].value, '−5.0%');
    assert.ok(h.hy2 !== undefined);
    assert.equal(timeAt(g, m.t0, m.t1, g.l - 1), null);
});

test('tooltip sits right of the crosshair, flips at the edge and stays inside the plot', () => {
    assert.deepEqual(tooltipPos(100, 800, 50, 360), { left: 112, top: 36 });
    assert.equal(tooltipPos(700, 800, 200, 360).left, 504);
    assert.equal(tooltipPos(100, 800, 340, 360).top, 230);
});

test('focus switches primary geometry and hover ring to the selected token', () => {
    const { m, lines, g } = world({});
    const g1 = geometry(lines, m.t0, m.t1, 800, 360, [], 1);
    assert.notEqual(g1.stems[5].y, g.stems[5].y);
    assert.equal(g1.peak.rawPrice, '$2.00');
    const px = g1.x(t0 + 10 * day), t = timeAt(g1, m.t0, m.t1, px) as number;
    const h1 = hoverAt(lines, g1, t, 1);
    assert.equal(h1.hy1, g1.y(lines[1].pct[10]));
    assert.equal(h1.ys[1].focus, true);
    assert.equal(h1.ys[0].focus, false);
});

test('each series keeps its own logo through the window', () => {
    const withImage = { ...(data as object), series: [{ label: 'A', image: 'https://img.test/a.png', candles: candles(30, i => 1 + i) }, { label: 'B', candles: candles(30, i => 2 + i) }] } as never;
    const lines = windowLines(buildModel(spec, withImage), t0);
    assert.deepEqual(lines.map(l => l.image), ['https://img.test/a.png', undefined]);
});
