"use client";

import { X } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import { resolveSeriesStyles } from '@/lib/charts/plotline';
import type { StatKey, StatsState, Tile } from './stats';
import { statTiles } from './stats';

const BAR_COUNT = 60;

/** Deterministic pseudo-random series for stats without historical candle fields. */
function seededSeries(seedStr: string, n: number): number[] {
    let x = 0;
    for (let i = 0; i < seedStr.length; i++) x = (x * 31 + seedStr.charCodeAt(i)) % 2147483647;
    x = Math.max(1, x);
    let v = 0.4;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
        x = (x * 16807) % 2147483647;
        v = Math.min(0.95, Math.max(0.08, v + (x / 2147483647 - 0.5) * 0.14 + 0.004));
        out.push(v);
    }
    return out;
}

/** Normalize an array of numbers to [0.08, 0.94] for sparkline rendering. */
function normalize(vals: number[]): number[] {
    let lo = Infinity, hi = -Infinity;
    for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = hi - lo || 1;
    return vals.map(v => 0.08 + ((v - lo) / span) * 0.86);
}

/** Sample up to `n` values evenly from `arr`. */
function sample<T>(arr: T[], n: number): T[] {
    if (arr.length <= n) return arr;
    return Array.from({ length: n }, (_, i) => arr[Math.floor((i / (n - 1)) * (arr.length - 1))]);
}

function toPoints(vals: number[]): string {
    if (vals.length < 2) return '0,26 1000,26';
    return vals.map((v, i) => `${((i * 1000) / (vals.length - 1)).toFixed(1)},${(50 - v * 46).toFixed(1)}`).join(' ');
}

function volumeBars(data: ChartData, colors: string[]): { h: string; c: string }[] {
    const candles = data.series[0]?.candles ?? [];
    const hasRealVol = candles.some(c => c[5] > 0);
    const raw = candles.length
        ? sample(candles, BAR_COUNT).map(c => (hasRealVol ? c[5] : Math.abs(c[4] - c[1]) || 1))
        : seededSeries(`${data.series.map(s => s.label).join('-')}-vol`, BAR_COUNT);
    const max = Math.max(...raw, 1e-9);
    return raw.map((v, i) => ({
        h: `${Math.max(12, Math.round((v / max) * 100))}%`,
        c: colors[i % colors.length] ?? 'var(--accent-secondary)',
    }));
}

function linePoints(key: StatKey, data: ChartData, idx: number): string {
    const s = data.series[idx];
    if (key === 'market_cap' && s && s.candles.length >= 2) {
        return toPoints(normalize(sample(s.candles, BAR_COUNT).map(c => c[4])));
    }
    return toPoints(seededSeries(`${s?.label ?? idx}-${key}`, BAR_COUNT));
}

/** Sub-panes rendered inside the chart card when stats are added. */
export default function StatPanes({ panes, stats, spec, data, onRemove }: {
    panes: StatKey[];
    stats: StatsState;
    spec: ChartSpec;
    data: ChartData;
    onRemove: (k: StatKey) => void;
}) {
    if (!panes.length) return null;
    const tiles: Tile[] = stats.status === 'ready' ? statTiles(stats.series) : [];
    const byKey = new Map(tiles.map(t => [t.key, t]));
    const active = panes.flatMap(k => { const t = byKey.get(k); return t ? [t] : []; });
    if (!active.length) return null;

    const styles = resolveSeriesStyles(spec.theme, spec.series.length);
    const colors = styles.map(s => s.color);
    const barColors = colors.length > 1 ? colors : [colors[0] ?? 'var(--accent-secondary)', 'var(--accent-fill)'];

    return (
        <div className="bld-panes">
            {active.map((t, i) => {
                const span2 = active.length === 1 || (active.length === 3 && i === 2);
                return (
                    <div key={t.key} className="bld-pane" style={{ gridColumn: span2 ? 'span 2' : 'auto' }}>
                        <div className="bld-pane-head">
                            <span className="bld-pane-title">{t.label}</span>
                            {t.rows.map((r, si) => (
                                <span key={r.symbol ?? si} className="bld-pane-val">
                                    <span className="bld-pane-dot" style={{ background: colors[si] ?? 'var(--accent-secondary)' }} />
                                    {r.symbol ? `${r.symbol} ${r.value}` : r.value}
                                </span>
                            ))}
                            <button type="button" className="bld-pane-rm" aria-label={`Remove ${t.label}`} onClick={() => onRemove(t.key)}>
                                <X size={12} />
                            </button>
                        </div>
                        {t.key === 'volume_24h' ? (
                            <div className="bld-pane-bars">
                                {volumeBars(data, barColors).map((b, bi) => (
                                    <span key={bi} style={{ flex: 1, height: b.h, background: b.c, borderRadius: '2px 2px 0 0' }} />
                                ))}
                            </div>
                        ) : (
                            <svg viewBox="0 0 1000 52" preserveAspectRatio="none" className="bld-pane-svg" aria-hidden>
                                {spec.series.map((_, si) => (
                                    <polyline
                                        key={si}
                                        points={linePoints(t.key, data, si)}
                                        fill="none"
                                        stroke={colors[si] ?? 'var(--accent-secondary)'}
                                        strokeWidth={si === 0 ? 2 : 1.5}
                                        strokeDasharray={si === 0 ? undefined : '4 3'}
                                        vectorEffect="non-scaling-stroke"
                                    />
                                )).reverse()}
                            </svg>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
