// Pure card layout shared by the SVG renderer and the canvas embed. No React and no value imports, so tests run it directly.
import type { Aspect } from '@plotline/types';

/** Width over height of the whole card. `satisfies` makes the table exhaustive over `Aspect` without widening the keys. */
export const RATIO = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1 } as const satisfies Record<Aspect, number>;
/** Every aspect, in toggle order. */
export const ASPECTS = Object.keys(RATIO) as Aspect[];
/** Width cap of the canvas card (builder, share page, embed); the height follows from the aspect. */
export const CARD_W = 960;

type Box = { x: number; y: number; w: number; h: number };

/** Card height for a width: fixed width in, height from the ratio. */
export const heightFor = (width: number, aspect: Aspect) => Math.round(width / RATIO[aspect]);

/** The card's vertical rhythm in CSS px, the same as the canvas card's CSS: 1px border, padding 20 24 16, 16 between rows, a 32px title row, a 16px footer. */
export const CARD = { border: 1, padX: 24, padTop: 20, padBottom: 16, gap: 16, titleH: 32, footH: 16 };

/**
 * Card height for a `width`-wide card, and the plot's box in it at scale `k`. `headerH` is what the rows between the top padding and the plot
 * take at k = 1 (title row, note, readouts, each with the gap before it), as laid out by the caller; the plot takes the rest above the footer.
 */
export function frame(width: number, aspect: Aspect, k: number, headerH: number): { H: number; plot: Box } {
    const H = heightFor(width, aspect), x = (CARD.border + CARD.padX) * k, y = (CARD.border + CARD.padTop + headerH + CARD.gap) * k;
    return { H, plot: { x, y, w: width - 2 * x, h: H - y - (CARD.border + CARD.padBottom + CARD.footH + CARD.gap) * k } };
}

type Size = { w: number; h: number };

/**
 * Flex-wrap of boxes left to right with `gap` between them and `rowGap` between rows, each box on the bottom of its row.
 * `end` (the wallet pill) goes right-aligned on the last row when it fits after the others, else on a row of its own.
 */
export function flow(items: Size[], end: Size | undefined, width: number, gap = 48, rowGap = 16) {
    const used = (r: Size[]) => r.reduce((x, b) => x + b.w + gap, -gap);
    const rows: Size[][] = [[]];
    for (const b of items) { const r = rows[rows.length - 1]; if (r.length && used(r) + gap + b.w > width) rows.push([b]); else r.push(b); }
    const tail = rows[rows.length - 1];
    if (end && tail.length && used(tail) + gap + end.w > width) rows.push([]);
    const out: Box[] = [];
    let endBox: Box | undefined, y = 0;
    rows.forEach((r, i) => {
        const last = i === rows.length - 1, rowH = Math.max(0, ...r.map(b => b.h), last && end ? end.h : 0);
        let x = 0;
        for (const b of r) { out.push({ x, y: y + rowH - b.h, w: b.w, h: b.h }); x += b.w + gap; }
        if (last && end) endBox = { x: width - end.w, y: y + rowH - end.h, w: end.w, h: end.h };
        y += rowH + rowGap;
    });
    return { items: out, end: endBox, height: y - rowGap };
}
