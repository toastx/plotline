import { BUILDER_W } from '@/lib/charts/layout';
import type { Tile } from './stats';
import { statTiles, type StatsState } from './stats';

/** Quiet static tiles under the chart card. Loading shows skeleton tiles, an error one short line. */
export default function StatsStrip({ state, seriesCount }: { state: StatsState; seriesCount: number }) {
    if (state.status === 'error') return <span className="ui-mono" style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>Stats unavailable</span>;
    const tiles: Tile[] | null = state.status === 'ready' ? statTiles(state.series) : null;
    if (tiles && !tiles.length) return null;
    return (
        <section aria-label="Stats" aria-busy={!tiles} className="bld-stats" style={{ maxWidth: BUILDER_W }}>
            {tiles
                ? tiles.map(t => (
                    <div key={t.label} className="bld-stat">
                        <span className="bld-stat-label">{t.label}</span>
                        {t.rows.map((r, i) => <div key={r.symbol ?? i} className="bld-stat-row">{r.symbol && <b>{r.symbol}</b>}<span>{r.value}</span></div>)}
                    </div>
                ))
                : [0, 1, 2].map(i => (
                    <div key={i} className="bld-stat" aria-hidden="true">
                        <i className="bld-bone" style={{ width: '45%', height: 16 }} />
                        {Array.from({ length: seriesCount }, (_, r) => <i key={r} className="bld-bone" style={{ height: 24 }} />)}
                    </div>
                ))}
        </section>
    );
}
