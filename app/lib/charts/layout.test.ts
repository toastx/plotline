import test from 'node:test';
import assert from 'node:assert/strict';
import { barsOf, drawdown, fit, movAvg, place, wrap, type Mark } from './layout.ts';

const mark = (t: number, label: string, short?: string): Mark => ({ t, v: 0, label, short });

test('place: a clashing label drops to the next lane, then to its short form, then to a bare dot', () => {
    const xs = (t: number) => t;
    const [a, b, c, d] = place(xs, 1000, [mark(0, 'Airdrop snapshot'), mark(10, 'Coinbase listing', 'CB'), mark(12, 'Burn vote'), mark(14, 'Another long label', 'Long')], 12, 2, 4);
    assert.deepEqual([a.lane, b.lane, c.lane], [0, 1, -1]);
    assert.equal(a.label, 'Airdrop snapshot');
    assert.equal(b.label, 'Coinbase listing');
    assert.equal(d.lane, -1);
});

test('place: labels flip to end-aligned at the right edge', () => {
    const [p] = place(t => t, 100, [mark(95, 'Listing')], 12, 1, 4);
    assert.equal(p.flip, true);
    assert.equal(p.lane, 0);
});

test('place: short form is used when the full label clashes in every lane', () => {
    const [, b] = place(t => t, 1000, [mark(0, 'A very long first label'), mark(5, 'Second long label', 'S2')], 12, 1, 4);
    assert.equal(b.label, '');
    const [, b2] = place(t => t, 1000, [mark(0, 'First'), mark(60, 'Second long label', 'S2')], 12, 1, 4);
    assert.equal(b2.label, 'Second long label');
});

test('barsOf merges candles into OHLCV bars', () => {
    const cs: [number, number, number, number, number, number][] = [[1, 10, 12, 9, 11, 5], [2, 11, 15, 10, 14, 7], [3, 14, 14, 8, 9, 1]];
    assert.deepEqual(barsOf(cs, 2), [{ t: 1, o: 10, h: 15, l: 9, c: 14, v: 12 }, { t: 3, o: 14, h: 14, l: 8, c: 9, v: 1 }]);
});

test('fit only ever shrinks the font', () => {
    assert.equal(fit('abc', 20, 1000), 20);
    assert.ok(fit('a'.repeat(100), 20, 200) < 20);
});

test('movAvg averages a centred window and shrinks at the edges', () => {
    assert.deepEqual(movAvg([1, 2, 3, 4, 5], 1), [1.5, 2, 3, 4, 4.5]);
});

test('drawdown finds the deepest fall, not the first or the last', () => {
    assert.deepEqual(drawdown([1, 2, 1.8, 3, 1.5, 2]), { peak: 3, trough: 4 });
    assert.equal(drawdown([1, 2, 3, 4]), undefined);
    assert.equal(drawdown([1, 0.995, 1]), undefined);
});

test('wrap breaks on spaces within the limit', () => {
    assert.deepEqual(wrap('Fall from the high to the low', 13), ['Fall from the', 'high to the', 'low']);
    assert.deepEqual(wrap('short', 40), ['short']);
});
