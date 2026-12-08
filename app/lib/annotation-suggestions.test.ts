import { expect, test } from 'vitest';
import { insightsFrom } from './annotation-suggestions.ts';

const day = 86400, t0 = 1_788_000_000;
// 30 daily closes: up to 130 on day 10, a 40% fall to 78 on day 20, then flat
const closes = Array.from({ length: 30 }, (_, i) => (i <= 10 ? 100 + 3 * i : i <= 20 ? 130 - 5.2 * (i - 10) : 78));
const data = {
    resolution: 'day', generated_at: 0, events: [], stats: { last: 78, change_pct: -22, since_anchor_pct: null, volume_24h: 0 },
    series: [{ label: 'AAA', candles: closes.map((c, i) => [t0 + i * day, c, c, c, c, 1] as [number, number, number, number, number, number]) }],
} as never;

test('suggestions name the high, the low and the fall, oldest first, each on its own candle', () => {
    const s = insightsFrom(data);
    expect(s.map(x => x.t)).toEqual([...s.map(x => x.t)].sort((a, b) => a - b));
    expect(s.find(x => x.short === 'AAA high')?.t).toBe(t0 + 10 * day);
    expect(s.find(x => x.short === 'AAA low')?.t).toBe(t0 + 20 * day);
    expect(s.some(x => x.short === 'AAA drawdown' && x.title.includes('40%'))).toBe(true);
    expect(s.every(x => x.type === 'insight' && x.title.length <= 120)).toBe(true);
});
