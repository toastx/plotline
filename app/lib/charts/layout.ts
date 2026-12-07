// Pure layout helpers shared by the chart styles. No React and no value imports, so `node --test` can run them.
import type { Candle } from '@plotline/types';

/** Estimated text width in px (no font metrics in SVG-land); measure real glyphs if labels clip. */
export const tw = (s: string | number, size: number, f = 0.57) => String(s).length * size * f;
/** Font size that keeps `s` within `maxW`. */
export const fit = (s: string, fs: number, maxW: number) => Math.min(fs, maxW / (s.length * 0.55));
export const last = <T,>(a: readonly T[]): T => a[a.length - 1];

/** One annotation on the line: `acc` marks the anchor. */
export type Mark = { t: number; v: number; label: string; short?: string; acc?: boolean };
export type Placed = { e: Mark; x: number; lane: number; flip: boolean; label: string };

/**
 * Greedy label layout. Each mark takes the first lane where its label (else its short form) clears the earlier ones;
 * labels flip to end-aligned at the right edge `xr`, and a mark that fits nowhere gets `lane: -1` (draw only its dot).
 */
export function place(xs: (t: number) => number, xr: number, items: Mark[], fs: number, lanes: number, pad: number): Placed[] {
    const used: number[][][] = Array.from({ length: lanes }, () => []);
    return items.map(e => {
        const x = xs(e.t);
        for (const label of [e.label, e.short ?? e.label]) {
            for (let lane = 0; lane < lanes; lane++) {
                const w = tw(label, fs, 0.52) + pad, flip = x + w > xr, L = flip ? x - w : x;
                if (used[lane].every(([a, b]) => L + w + pad < a || L > b + pad)) { used[lane].push([L, L + w]); return { e, x, lane, flip, label }; }
            }
        }
        return { e, x, lane: -1, flip: false, label: '' };
    });
}

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
/** Merge every `per` candles into one bar (first open, highest high, lowest low, last close, summed volume). */
export const barsOf = (cs: readonly Candle[], per: number): Bar[] =>
    Array.from({ length: Math.ceil(cs.length / per) }, (_, i) => {
        const c = cs.slice(i * per, (i + 1) * per);
        return { t: c[0][0], o: c[0][1], h: Math.max(...c.map(x => x[2])), l: Math.min(...c.map(x => x[3])), c: last(c)[4], v: c.reduce((s, x) => s + x[5], 0) };
    });

/** Centred moving average over `2w + 1` samples (shrinking at the edges). */
export const movAvg = (v: readonly number[], w: number): number[] => {
    const sum = [0];
    for (const x of v) sum.push(sum[sum.length - 1] + x);
    return v.map((_, i) => { const a = Math.max(0, i - w), b = Math.min(v.length - 1, i + w); return (sum[b + 1] - sum[a]) / (b - a + 1); });
};

/** The deepest peak-to-trough fall in `c` as indices, or undefined when it never falls by at least `min` (share of the peak). */
export function drawdown(c: readonly number[], min = 0.01): { peak: number; trough: number } | undefined {
    let peak = 0, worst = min, out: { peak: number; trough: number } | undefined;
    for (let i = 1; i < c.length; i++) {
        if (c[i] > c[peak]) peak = i;
        if (1 - c[i] / c[peak] > worst) { worst = 1 - c[i] / c[peak]; out = { peak, trough: i }; }
    }
    return out;
}

/** Greedy word wrap into lines of at most `n` characters. */
export const wrap = (s: string, n: number): string[] => s.match(new RegExp(`\\S.{0,${n - 1}}(?=\\s|$)`, 'g')) ?? [s];
