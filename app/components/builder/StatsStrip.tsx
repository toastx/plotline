"use client";

import { useState, type CSSProperties } from 'react';
import { ArrowUpRight, Ban, ChartColumn, Check, MousePointerClick } from 'lucide-react';
import { statTiles, type StatKey, type StatsState, type Tile } from './stats';

export const MAX_PANES = 3;
export type HoverMode = 'add' | 'new';

/** Interactive stat tiles under the chart card. Clicking adds/removes a pane; "New chart" runs a stat comparison. */
export default function StatsStrip({ state, seriesCount, panes, onTogglePane, onNewChart, onHover }: {
    state: StatsState;
    seriesCount: number;
    panes: StatKey[];
    onTogglePane: (k: StatKey) => void;
    onNewChart: (t: Tile) => void;
    onHover: (t: Tile | null, mode: HoverMode) => void;
}) {
    const [hovered, setHovered] = useState<StatKey | null>(null);

    if (state.status === 'error') return <span className="ui-mono" style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>Stats unavailable</span>;
    const tiles: Tile[] | null = state.status === 'ready' ? statTiles(state.series) : null;
    if (tiles && !tiles.length) return null;

    const maxReached = panes.length >= MAX_PANES;

    return (
        <section aria-label="Stats" aria-busy={!tiles} className="bld-stats-wrap">
            <div className="bld-stats-head">
                <span><ChartColumn size={12} />Stats you can add</span>
                <span className="bld-stats-hint"><MousePointerClick size={12} />Click a stat to add it to your chart</span>
            </div>
            <div className="bld-stats" style={{ '--cols': tiles?.length ?? 4 } as CSSProperties}>
                {tiles ? tiles.map(t => {
                    const inChart = panes.includes(t.key);
                    const isHover = hovered === t.key;
                    const disabled = !inChart && maxReached;
                    const badge = inChart
                        ? { icon: Check, label: 'On chart' }
                        : isHover && maxReached
                            ? { icon: Ban, label: 'Max 3' }
                            : null;
                    return (
                        <div
                            key={t.key}
                            role="button"
                            tabIndex={0}
                            aria-pressed={inChart}
                            className="bld-stat"
                            data-in={inChart || undefined}
                            data-hover={isHover || undefined}
                            data-disabled={disabled || undefined}
                            onClick={() => { if (!disabled) onTogglePane(t.key); }}
                            onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !disabled) { e.preventDefault(); onTogglePane(t.key); } }}
                            onMouseEnter={() => { setHovered(t.key); onHover(t, 'add'); }}
                            onMouseLeave={() => { setHovered(null); onHover(null, 'add'); }}
                        >
                            <div className="bld-stat-top">
                                <span className="bld-stat-label">{t.label}</span>
                                <span className="bld-stat-acts">
                                    {badge && (
                                        <span className="bld-stat-badge">
                                            <badge.icon size={12} />{badge.label}
                                        </span>
                                    )}
                                    <span
                                        role="button"
                                        tabIndex={-1}
                                        className="bld-stat-new"
                                        onClick={e => { e.stopPropagation(); onNewChart(t); }}
                                        onMouseEnter={() => onHover(t, 'new')}
                                        onMouseLeave={() => onHover(t, 'add')}
                                    >
                                        New chart<ArrowUpRight size={12} />
                                    </span>
                                </span>
                            </div>
                            {t.rows.map((r, i) => (
                                <div key={r.symbol ?? i} className="bld-stat-row">
                                    {r.symbol && <b>{r.symbol}</b>}
                                    <span>{r.value}</span>
                                </div>
                            ))}
                            {isHover && <span className="bld-stat-tip">{t.info}</span>}
                        </div>
                    );
                }) : [0, 1, 2, 3].map(i => (
                    <div key={i} className="bld-stat" aria-hidden="true">
                        <i className="bld-bone" style={{ width: '45%', height: 16 }} />
                        {Array.from({ length: seriesCount }, (_, r) => <i key={r} className="bld-bone" style={{ height: 24 }} />)}
                    </div>
                ))}
            </div>
        </section>
    );
}
