// Pure card layout shared by the SVG renderer and the canvas embed. No React and no value imports, so tests run it directly.
import type { Aspect } from '@plotline/types';

/** Width over height of the whole card. `satisfies` makes the table exhaustive over `Aspect` without widening the keys. */
export const RATIO = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1 } as const satisfies Record<Aspect, number>;
/** Every aspect, in toggle order. */
export const ASPECTS = Object.keys(RATIO) as Aspect[];
/** Share of the inner width the aside panel takes; the canvas embed sizes its CSS panel with the same number. */
export const ASIDE_SHARE = 0.3;

/** Width cap of the canvas card (builder, share page, embed); the height follows from the aspect. */
export const CARD_W = 960;
/** The builder's card is larger: it has the room, and the annotations drawer opens over it. */
export const BUILDER_W = 1200;

export type Box = { x: number; y: number; w: number; h: number };

/** Card height for a width: fixed width in, height from the ratio. */
export const heightFor = (width: number, aspect: Aspect) => Math.round(width / RATIO[aspect]);

/**
 * Boxes of a `width`-wide card at scale `k`: the plot, and the aside panel beside it when there is one.
 * Padding, the 104px header and the 34px footer are those of the static renderer.
 */
export function frame(width: number, aspect: Aspect, k: number, hasAside: boolean): { H: number; plot: Box; aside?: Box } {
    const pad = 22 * k, gap = 16 * k, top = 104 * k, H = heightFor(width, aspect);
    const inner = width - 2 * pad, asideW = hasAside ? inner * ASIDE_SHARE : 0;
    const plot = { x: pad, y: top, w: inner - (hasAside ? asideW + gap : 0), h: H - top - 34 * k };
    return { H, plot, aside: hasAside ? { x: plot.x + plot.w + gap, y: top, w: asideW, h: plot.h } : undefined };
}

/** Word wrap into lines of at most `n` characters; line breaks in `s` are kept and a word longer than `n` is split. */
export const wrap = (s: string, n: number): string[] =>
    s.split('\n').flatMap(line => line.match(new RegExp(`\\S.{0,${n - 1}}(?=\\s|$)|\\S{1,${n}}`, 'g')) ?? ['']);
