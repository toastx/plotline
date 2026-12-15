// Run with `npm test`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildModel } from './model.ts';
import { anchorLevel, bucket, candleGeometry, geometry, extremes, swingPill, curvePath, eventPills, hoverAt, lineRefs, maxPoints, overlays, rangeFrom, resolveSeriesStyles, seriesPaths, smoothStepPath, thinLine, tooltipPos, visibleRanges, windowLines } from './plotline.ts';

const day = 86400, t0 = Date.UTC(2026, 8, 1) / 1000;
const candles = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => [t0 + i * day, f(i), f(i), f(i), f(i), 1] as [number, number, number, number, number, number]);
const spec = { v: 1, variant: 'hairline', title: 't', series: [], range: { from: '', to: null }, annotations: [], theme: { mode: 'light', accent: '#4ADE80' } } as never;
const data = {
    view_from: t0, resolution: 'day', generated_at: 0, events: [], stats: { last: 1, change_pct: 0, since_anchor_pct: null, since_anchor_pcts: [null, null], volume_24h: 0 },
    series: [{ label: 'A', candles: candles(30, i => 1 + i * 0.1) }, { label: 'B', candles: candles(30, i => 2 - i * 0.01) }],
} as never;

test('series are rebased to % change from the first close in the window', () => {
    const m = buildModel(spec, data);
    const all = windowLines(m, m.t0);
    assert.equal(all[0].color, '#758BFD');
    assert.equal(windowLines(buildModel({ ...(spec as object), variant: 'heat' } as never, data), m.t0)[0].color, 'var(--text-primary)');   // heat has fixed colours
    assert.equal(all[1].color, '#FF8600');
    assert.equal(all[0].line, 'solid');
    assert.equal(all[1].line, 'dotted');
    assert.deepEqual(resolveSeriesStyles({
        mode: 'dark',
        accent: '#4CE0B3',
        series: [{ color: '#4CE0B3', line: 'dotted' }, { color: '#FF6B8E', line: 'solid' }],
    }, 2), [{ color: '#4CE0B3', line: 'dotted' }, { color: '#FF6B8E', line: 'solid' }]);
    assert.equal(all[0].pct[0], 0);
    assert.ok(Math.abs(all[0].change - 290) < 1e-9);
    const late = windowLines(m, t0 + 20 * day);
    assert.equal(late[0].t[0], t0);              // full history kept for pan/zoom out
    assert.equal(late[0].base, late[0].c[20]);
    assert.equal(late[0].pct[20], 0);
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

test('event pills sit in rows from the top, the anchor holds the first spot, and a fifth row is dropped', () => {
    const at = (d: number) => ({ t: t0 + d * day, label: 'Mainnet launch', short: 'Demo' });
    const w = (s: string) => s.length * 7;   // 98 wide with the padding: ~4 days of the 25px a day
    const far = world({ events: [at(5), at(20)] });
    assert.deepEqual(eventPills(far.m, far.lines[0], far.g, undefined, () => true, w).map(p => p.y), [4, 4]);
    const stacked = world({ events: [at(8), at(9), at(10)] });
    assert.deepEqual(eventPills(stacked.m, stacked.lines[0], stacked.g, undefined, () => true, w).map(p => p.y), [4, 32, 60]);
    const anchored = eventPills(stacked.m, stacked.lines[0], stacked.g, { left: stacked.g.x(t0 + 8 * day) - 40, w: 90 }, () => true, w);
    assert.equal(anchored[0].y, 32);   // the first spot of row 0 is the anchor's
    const five = world({ events: [at(8), at(8), at(8), at(8), at(8)] });
    assert.equal(eventPills(five.m, five.lines[0], five.g, undefined, () => true, w).length, 4);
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

test('toolbar ranges show 1D/7D/1M/3M only when the loaded data is at least that long', () => {
    const { m } = world({});                       // 29 days of daily candles
    assert.deepEqual(visibleRanges(m), ['7D']);    // 1D has <6 candles, 1M and 3M exceed 29 days
    assert.equal(rangeFrom(m, '7D'), m.t1 - 7 * day);
    assert.equal(rangeFrom(m, '1Y'), m.t0);        // never before the loaded data

    const hr = 3600;
    const yearData = {
        ...(data as object),
        series: [{ label: 'A', candles: Array.from({ length: 24 * 100 }, (_, i) => [t0 + i * hr, 10, 10, 10, 10, 1]) }],
    } as never;
    assert.deepEqual(visibleRanges(buildModel(spec, yearData)), ['1D', '7D', '1M', '3M']);
});

test('hover snaps to the nearest series-1 candle and reports one % per series', () => {
    const { lines, g } = world({});
    const t = t0 + 10 * day + 3600;
    const h = hoverAt(lines, g, t);
    assert.equal(h.t, t0 + 10 * day);
    assert.equal(h.date, 'Fri, Sep 11, 2026');
    assert.deepEqual(h.rows.map(r => r.label), ['A', 'B']);
    assert.equal(h.rows[0].value, '+100.0%');      // 1.0 -> 2.0
    assert.equal(h.rows[1].value, '−5.0%');
    assert.ok(h.hy2 !== undefined);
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
    const h1 = hoverAt(lines, g1, t0 + 10 * day, 1);
    assert.equal(h1.hy1, g1.y(lines[1].pct[10]));
    assert.equal(h1.ys[1].focus, true);
    assert.equal(h1.ys[0].focus, false);
});

test('each series keeps its own logo through the window', () => {
    const withImage = { ...(data as object), series: [{ label: 'A', image: 'https://img.test/a.png', candles: candles(30, i => 1 + i) }, { label: 'B', candles: candles(30, i => 2 + i) }] } as never;
    const lines = windowLines(buildModel(spec, withImage), t0);
    assert.deepEqual(lines.map(l => l.image), ['https://img.test/a.png', undefined]);
});

type C = [number, number, number, number, number, number];
const ohlcv = (rows: [o: number, h: number, l: number, c: number, v: number][]): C[] => rows.map((r, i) => [t0 + i * day, ...r]);
const candleLine = (rows: C[]) => windowLines(buildModel(spec, { ...(data as object), series: [{ label: 'A', candles: rows }] } as never), t0)[0];

test('a candle is a wick over [low, high] with a body between open and close', () => {
    const line = candleLine(ohlcv([[1, 3, 0.5, 2, 10], [2, 3, 1, 1.5, 10], [2, 2.5, 1.5, 2, 10]]));
    const g = candleGeometry(line, t0, t0 + 2 * day, 800, 360, day);
    const [up, down, doji] = g.bars;
    assert.equal(up.up, true);
    assert.equal(down.up, false);
    assert.ok(up.wick[0] < up.body[0] && up.body[1] < up.wick[1]);          // higher price, smaller y
    assert.ok(up.wick[0] >= g.top && up.wick[1] <= g.bottom);
    assert.ok(Math.abs(up.body[1] - up.body[0] - (up.wick[1] - up.wick[0]) * (1 / 2.5)) < 1e-9);   // body 1..2 of a wick 0.5..3
    assert.ok(up.body[0] < down.body[1] && down.body[0] < up.body[1]);       // 1..2 and 1.5..2 overlap
    assert.equal(doji.body[1] - doji.body[0], 1);                            // flat candles stay one pixel tall
    assert.ok(g.bars[0].x > g.l && g.bars[2].x < g.r);                       // half a slot of room at both ends
});

test('candles fill the whole plot height', () => {
    const g = candleGeometry(candleLine(ohlcv([[1, 2, 1, 2, 100], [2, 3, 2, 3, 50]])), t0, t0 + day, 800, 360, day);
    const ys = g.bars.flatMap(b => b.wick);
    assert.ok(Math.min(...ys) >= g.top && Math.max(...ys) <= g.bottom);
    assert.ok(g.bottom - Math.max(...ys) < (g.bottom - g.top) * 0.1);       // the lowest wick sits near the bottom of the plot, no panel under it
});

test('dense candles merge on a fixed index grid', () => {
    const k = ohlcv(Array.from({ length: 10 }, (_, i) => [i, i + 2, i - 1, i + 1, 1] as [number, number, number, number, number]));
    const g = bucket(k, 0, 4);
    assert.deepEqual(g.map(c => c[0]), [t0, t0 + 4 * day, t0 + 8 * day]);
    assert.deepEqual(g[1].slice(1), [4, 9, 3, 8, 4]);                        // open of the first, high max, low min, close of the last, volume sum
    assert.deepEqual(bucket(k.slice(2), 2, 4).map(c => c[5]), [2, 4, 2]);    // a slice starting at index 2 keeps the same groups
    const wide = candleLine(ohlcv(Array.from({ length: 1000 }, (_, i) => [1 + i, 2 + i, i, 1 + i, 1] as [number, number, number, number, number])));
    assert.ok(candleGeometry(wide, t0, t0 + 999 * day, 800, 360, day).bars.length <= (800 - 52 - 12) / 4 + 1);
});

test('the kind defaults by series count and the area kind carries the anchor level', () => {
    assert.equal(buildModel(spec, data).kind, 'pct');
    const one = { ...(data as object), series: [{ label: 'A', candles: candles(30, i => 1 + i * 0.1) }], anchor: { t: t0 + 5 * day, price: 1.5, kind: 'called' } } as never;
    const m = buildModel(spec, one), lines = windowLines(m, m.t0);
    assert.equal(m.kind, 'area');
    const level = anchorLevel(m, lines);
    assert.ok(level && Math.abs(level.v - 50) < 1e-9 && level.label === 'Shared $1.50');
    assert.deepEqual(lineRefs(m, lines), [level.v]);
    const forced = buildModel({ ...(spec as object), theme: { ...(spec as { theme: object }).theme, kind: 'pct' } } as never, { ...(one as object) } as never);
    assert.equal(anchorLevel(forced, windowLines(forced, forced.t0)), undefined);
    const theme = (o: object) => ({ ...(spec as object), theme: { ...(spec as { theme: object }).theme, ...o } }) as never;
    assert.equal(buildModel(theme({ mode: 'classic' }), one).kind, 'candles');              // classic is the candlestick theme
    assert.equal(buildModel(theme({ mode: 'classic' }), data).kind, 'pct');                 // candles draw one series only
    assert.equal(buildModel(theme({ kind: 'candles' }), one).kind, 'area');                 // and only in classic
});

test('thinLine uses time-anchored M4 decimation: stable under pan, preserves spikes, draws all when sparse', () => {
    const hr = 3600, n = 200;
    const spikeAt = 103, dipAt = 105;
    const prices = Array.from({ length: n }, (_, i) => (i === spikeAt ? 500 : i === dipAt ? 1 : 100 + Math.sin(i / 5)));
    const denseData = {
        ...(data as object),
        series: [{ label: 'A', candles: prices.map((p, i) => [t0 + i * hr, p, p, p, p, 1]) }],
    } as never;
    const [l] = windowLines(buildModel(spec, denseData), t0);

    // Fewer candles than columns -> draw all candles in range (indices 9..30 inclusive = 22)
    const sparse = thinLine(l, t0 + 10 * hr, t0 + 30 * hr, 100);
    assert.equal(sparse.t.length, 22);

    // Panning by 1 candle with fixed span keeps the exact same points in the overlapping buckets
    const a = thinLine(l, t0 + 20 * hr, t0 + 180 * hr, 20);
    const b = thinLine(l, t0 + 21 * hr, t0 + 181 * hr, 20);
    const overlapA = a.t.filter(t => t >= t0 + 32 * hr && t <= t0 + 168 * hr);
    const overlapB = b.t.filter(t => t >= t0 + 32 * hr && t <= t0 + 168 * hr);
    assert.deepEqual(overlapA, overlapB);

    // Both spike and dip survive M4 decimation
    assert.ok(a.c.includes(500), 'spike survived M4');
    assert.ok(a.c.includes(1), 'dip survived M4');

    // Flow (curve) and Rival (bench) sample at denser spacing than before
    assert.equal(maxPoints('curve', 800), Math.ceil((800 - 52 - 12) / 6));
    assert.equal(maxPoints('bench', 800), Math.ceil((800 - 52 - 12) / 12));
    assert.equal(maxPoints('heat', 800), 800 - 52 - 12);
});

test('smoothStepPath holds each level, then eases over the last 30% with horizontal tangents', () => {
    const pts: [number, number][] = [[0, 10], [100, 50], [200, 30]];
    assert.equal(smoothStepPath(pts), 'M0.0 10.0H70.0C85.0 10.0 85.0 50.0 100.0 50.0H170.0C185.0 50.0 185.0 30.0 200.0 30.0');
});

test('curvePath is monotone: no control point leaves the range of its segment, and a flat run stays flat', () => {
    const pts: [number, number][] = [[0, 10], [10, 50], [20, 12], [30, 12], [40, 12], [50, 30]];
    const d = curvePath(pts), nums = d.split(/[MC]/).filter(Boolean).map(seg => seg.trim().split(/\s+/).map(Number));
    assert.ok(d.startsWith('M0.0 10.0C') && nums.length === pts.length);
    nums.slice(1).forEach((c, i) => {
        const [y0, y1] = [pts[i][1], pts[i + 1][1]], lo = Math.min(y0, y1), hi = Math.max(y0, y1);
        [c[1], c[3]].forEach(y => assert.ok(y >= lo - 1e-9 && y <= hi + 1e-9, `segment ${i}: ${y} outside ${lo}..${hi}`));
        assert.deepEqual([c[4], c[5]], pts[i + 1]);   // through every point
    });
    assert.deepEqual([nums[3][1], nums[3][3]], [12, 12]);   // the plateau between 20 and 30 is a straight run
});

test('series colours start from the theme: ink orange, orange indigo, unless the user picked one', () => {
    const accent = '#758BFD';   // the neutral default accent
    assert.deepEqual(resolveSeriesStyles({ mode: 'ink', accent }, 3).map(x => x.color), ['#FF8600', '#F1F2F6', '#AEB8FE']);
    assert.deepEqual(resolveSeriesStyles({ mode: 'orange', accent }, 3).map(x => x.color), ['#27187E', '#095A4F', '#8C1034']);
    assert.equal(resolveSeriesStyles({ mode: 'ink', accent: '#4CE0B3' }, 1)[0].color, '#4CE0B3');
    assert.equal(resolveSeriesStyles({ mode: 'orange', accent, series: [{ color: '#FFFFFF' }] }, 1)[0].color, '#FFFFFF');
    assert.deepEqual(resolveSeriesStyles({ mode: 'light', accent }, 2).map(x => x.color), ['#758BFD', '#FF8600']);
});

test('seriesPaths closes each sampled line down to the plot bottom', () => {
    const { lines, g } = world({}), [p] = seriesPaths(lines, g, 'curve');
    assert.ok(p.d.startsWith('M') && p.area.startsWith(p.d));
    assert.ok(p.area.endsWith(`L${g.x(lines[0].t[lines[0].t.length - 1]).toFixed(1)} ${g.bottom.toFixed(1)}L${g.l.toFixed(1)} ${g.bottom.toFixed(1)}Z`));
    assert.equal(seriesPaths(lines, g, 'layers')[1].d, g.paths[1]);
});

test('only the one high and the one low are marked, as wanted', () => {
    const v = [0, 10, 4, 9, 2, 8, 20, 12, 15];
    assert.deepEqual(extremes(v, v, { highs: true, lows: true }), [{ i: 6, high: true }, { i: 0, high: false }]);
    assert.deepEqual(extremes(v, v, { highs: true, lows: false }), [{ i: 6, high: true }]);
    assert.deepEqual(extremes([1, 1], [1, 1], { highs: true, lows: true }), [{ i: 0, high: true }]);   // flat: one mark, not two on one bar
    assert.deepEqual(extremes([], [], { highs: true, lows: true }), []);
});

test('a swing pill sits above a high, below a low, and never leaves the plot', () => {
    const box = { l: 50, r: 400, top: 30, bottom: 300 };
    assert.deepEqual(swingPill({ x: 200, y: 150, high: true }, 60, box), { left: 170, top: 122, w: 60 });
    assert.deepEqual(swingPill({ x: 200, y: 150, high: false }, 60, box), { left: 170, top: 158, w: 60 });
    assert.deepEqual(swingPill({ x: 200, y: 35, high: true }, 60, box), { left: 210, top: 30, w: 60 });     // no room above: beside
    assert.deepEqual(swingPill({ x: 380, y: 295, high: false }, 60, box), { left: 310, top: 280, w: 60 });  // and left of it at the right edge
    assert.equal(swingPill({ x: 52, y: 150, high: true }, 60, box).left, 50);
    assert.equal(swingPill({ x: 398, y: 150, high: true }, 60, box).left, 340);
});
