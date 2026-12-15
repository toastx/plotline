// Annotation suggestions computed from a chart's own prices: the period high and low, the biggest day, the deepest fall.
// News headlines come from the API (`POST /v1/charts/news`) and are mapped by `newsFrom`.
import type { ChartData } from '@plotline/types';
import type { NewsResponse } from '@plotline/types';
import { fmtDay, fmtPct, fmtPrice } from './charts/model.ts';

/** `t` is in seconds; `title`, `short` and `desc` are the annotation text, its short form and the longer description. */
type Base = { t: number; title: string; short: string; desc: string };
export type Suggestion = ({ type: 'insight' } & Base) | ({ type: 'news'; source: string; url: string } & Base);

const DAY = 86400;
const MIN_MOVE = 5; // percent; smaller day moves are noise
const MAX_ITEMS = 10;

/** Notable moments per series, oldest first, at most `MAX_ITEMS`. */
export function insightsFrom(data: ChartData): Suggestion[] {
    const out: Suggestion[] = [];
    for (const { label, candles: c } of data.series) {
        if (c.length < 3) continue;
        const step = (c[c.length - 1][0] - c[0][0]) / (c.length - 1), w = Math.max(1, Math.round(DAY / step));
        const at = (pick: (k: number) => number, better: (a: number, b: number) => boolean) => c.reduce((best, _, i) => (better(pick(i), pick(best)) ? i : best), 0);
        const hi = at(i => c[i][2], (a, b) => a > b), lo = at(i => c[i][3], (a, b) => a < b);
        out.push({ type: 'insight', t: c[hi][0], title: `${label} hits its high of ${fmtPrice(c[hi][2])}`, short: `${label} high`, desc: `Highest price in the range, ${fmtPct((c[hi][2] / c[0][4] - 1) * 100)} from the start.` });
        out.push({ type: 'insight', t: c[lo][0], title: `${label} drops to its low of ${fmtPrice(c[lo][3])}`, short: `${label} low`, desc: `Lowest price in the range, ${fmtPct((c[lo][3] / c[0][4] - 1) * 100)} from the start.` });
        // The strongest rise and fall over about a day, kept when they are big enough to matter
        const move = (i: number) => (c[i + w][4] / c[i][4] - 1) * 100;
        for (const [sign, verb] of [[1, 'jumps'], [-1, 'falls']] as const) {
            let best = -1;
            for (let i = 0; i + w < c.length; i++) if (best < 0 || sign * move(i) > sign * move(best)) best = i;
            if (best >= 0 && sign * move(best) >= MIN_MOVE) {
                const p = move(best);
                out.push({ type: 'insight', t: c[best + w][0], title: `${label} ${verb} ${Math.abs(p).toFixed(1)}% in a day`, short: `${label} ${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(0)}%`, desc: `From ${fmtPrice(c[best][4])} on ${fmtDay(c[best][0])} to ${fmtPrice(c[best + w][4])} on ${fmtDay(c[best + w][0])}.` });
            }
        }
        // The deepest fall from a running peak, when it is at least 10%
        let peak = 0, worst = 0.1, dd: { peak: number; trough: number } | undefined;
        for (let i = 1; i < c.length; i++) {
            if (c[i][4] > c[peak][4]) peak = i;
            if (1 - c[i][4] / c[peak][4] > worst) { worst = 1 - c[i][4] / c[peak][4]; dd = { peak, trough: i }; }
        }
        if (dd) out.push({ type: 'insight', t: c[dd.trough][0], title: `${label} falls ${((1 - c[dd.trough][4] / c[dd.peak][4]) * 100).toFixed(0)}% from its peak`, short: `${label} drawdown`, desc: `From ${fmtPrice(c[dd.peak][4])} on ${fmtDay(c[dd.peak][0])} down to ${fmtPrice(c[dd.trough][4])} on ${fmtDay(c[dd.trough][0])}.` });
    }
    return out.sort((a, b) => a.t - b.t).slice(0, MAX_ITEMS);
}

/** Headlines as suggestions, oldest first. Only http(s) links are kept: the URL is opened from the page. */
export const newsFrom = (items: NewsResponse['items']): Suggestion[] =>
    items.filter(n => /^https?:\/\//.test(n.url)).map((n): Suggestion => ({ type: 'news', t: n.t / 1000, title: n.title, short: n.source, desc: n.desc, source: n.source, url: n.url })).sort((a, b) => a.t - b.t);
