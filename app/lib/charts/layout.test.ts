import { describe, expect, test } from 'vitest';
import type { Aspect } from '@plotline/types';
import { frame, heightFor, wrap } from './layout.ts';

const W = 800, K = 1, PAD = 22, TOP = 104, FOOT = 34, GAP = 16, ASIDE_W = (W - 2 * PAD) * 0.3;

describe('frame', () => {
    const heights: [Aspect, number][] = [['16:9', 450], ['4:3', 600], ['1:1', 800]];

    test.each(heights)('%s: height comes from the ratio and the plot takes the rest of the card', (aspect, H) => {
        expect(heightFor(W, aspect)).toBe(H);
        expect(frame(W, aspect, K, false)).toEqual({ H, plot: { x: PAD, y: TOP, w: W - 2 * PAD, h: H - TOP - FOOT }, aside: undefined });
    });

    test.each(heights)('%s: the aside sits right of the plot, same top and height, ending at the right padding', (aspect, H) => {
        const { plot, aside } = frame(W, aspect, K, true);
        expect(plot.w).toBeCloseTo(W - 2 * PAD - ASIDE_W - GAP);
        expect(plot.h).toBe(H - TOP - FOOT);
        expect(aside).toBeDefined();
        expect(aside?.x).toBeCloseTo(plot.x + plot.w + GAP);
        expect(aside?.x).toBeCloseTo(W - PAD - ASIDE_W);
        expect(aside).toMatchObject({ y: TOP, h: plot.h });
    });

    test('everything scales with k', () => {
        const { plot } = frame(1200, '16:9', 1.5, false);
        expect(plot).toEqual({ x: 33, y: 156, w: 1134, h: 675 - 156 - 51 });
    });
});

describe('wrap', () => {
    test('breaks on spaces within the limit', () => {
        expect(wrap('Fall from the high to the low', 13)).toEqual(['Fall from the', 'high to the', 'low']);
        expect(wrap('short', 40)).toEqual(['short']);
    });

    test('keeps line breaks and splits a word longer than the limit', () => {
        expect(wrap('one\n\ntwo', 10)).toEqual(['one', '', 'two']);
        expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
    });
});
