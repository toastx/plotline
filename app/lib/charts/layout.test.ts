import { describe, expect, test } from 'vitest';
import type { Aspect } from '@plotline/types';
import { CARD, flow, frame, heightFor } from './layout.ts';
import { baseline, textWidth, wrapText } from './text-width.ts';

describe('frame', () => {
    const heights: [Aspect, number][] = [['16:9', 450], ['4:3', 600], ['1:1', 800]];

    test.each(heights)('%s: height comes from the ratio, the plot starts under the header and ends above the footer', (aspect, H) => {
        expect(heightFor(800, aspect)).toBe(H);
        const { plot } = frame(800, aspect, 1, 98);   // a title row and one readout row: 32 + 16 + 66... as the caller sums them
        expect(plot).toEqual({ x: 25, y: 1 + 20 + 98 + 16, w: 750, h: H - 135 - (1 + 16 + 16 + 16) });
    });

    test('everything scales with k', () => {
        const { plot } = frame(1200, '16:9', 1.5, 98);
        expect(plot).toEqual({ x: 37.5, y: 202.5, w: 1125, h: 675 - 202.5 - 73.5 });
        expect(CARD.footH).toBe(16);
    });
});

describe('flow', () => {
    const box = (w: number, h = 66) => ({ w, h });

    test('boxes sit on a row 48 apart and wrap when the next one would not fit', () => {
        const r = flow([box(200), box(200), box(200)], undefined, 500);
        expect(r.items.map(b => [b.x, b.y])).toEqual([[0, 0], [248, 0], [0, 82]]);
        expect(r.height).toBe(66 * 2 + 16);
    });

    test('the end box is right-aligned on the last row if it fits, else it gets its own row and sits on the row bottom', () => {
        const fits = flow([box(100)], box(200, 30), 500);
        expect(fits.end).toEqual({ x: 300, y: 36, w: 200, h: 30 });
        expect(fits.height).toBe(66);
        const wraps = flow([box(300)], box(200, 30), 500);
        expect(wraps.end).toEqual({ x: 300, y: 82, w: 200, h: 30 });
        expect(wraps.height).toBe(66 + 16 + 30);
    });
});

describe('text', () => {
    test('widths follow the font: tabular digits are all 600, letter spacing adds per character', () => {
        expect(textWidth('111', 10, 400, true)).toBeCloseTo(18);
        expect(textWidth('111', 10, 400, false)).toBeLessThan(18);
        expect(textWidth('ab', 10, 400, false, -1)).toBeCloseTo((572 + 667) / 100 - 2, 0);
    });

    test('baseline centres the font box in the line box', () => {
        expect(baseline(24, 16)).toBeCloseTo(18.53, 1);
        expect(baseline(16, 12, true)).toBeCloseTo(12.26, 1);
    });

    test('wrapText breaks on spaces within the width, keeps line breaks and long words', () => {
        const w = (s: string) => s.length;
        expect(wrapText('Fall from the high to the low', 13, w)).toEqual(['Fall from the', 'high to the', 'low']);
        expect(wrapText('one\n\ntwo', 10, w)).toEqual(['one', '', 'two']);
        expect(wrapText('abcdefghij kl', 4, w)).toEqual(['abcdefghij', 'kl']);
    });
});
