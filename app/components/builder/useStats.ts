import { useEffect, useRef, useState } from 'react';
import type { ChartSpec, SeriesStats } from '@plotline/types';
import { getStats, isAbort } from '@/lib/client-api';
import { requestSpec, statsKey } from '@/lib/spec-edit';
import type { StatsState } from './stats';

type Settled = { key: string; series: SeriesStats[] | null };   // null: the request failed

/**
 * Stats for the chart's series and range. Nothing is fetched while `on` is false; answers are cached per series + range
 * (cosmetic edits never refetch) and a request for a superseded key is aborted.
 */
export function useStats(spec: ChartSpec | null, on: boolean): StatsState {
    const cache = useRef(new Map<string, SeriesStats[]>());
    const [settled, setSettled] = useState<Settled | null>(null);
    const key = spec ? statsKey(spec) : '';
    useEffect(() => {
        if (!on || !spec) return;
        const hit = cache.current.get(key);
        if (hit) { setSettled({ key, series: hit }); return; }
        const ac = new AbortController();
        getStats({ spec: requestSpec(spec) }, ac.signal).then(
            r => { cache.current.set(key, r.series); setSettled({ key, series: r.series }); },
            (e: unknown) => { if (!isAbort(e)) setSettled({ key, series: null }); },
        );
        return () => ac.abort();
        // `key` is what the request depends on; the rest of the spec is cosmetic here
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [on, key]);
    if (settled?.key !== key) return { status: 'loading' };
    return settled.series ? { status: 'ready', series: settled.series } : { status: 'error' };
}
