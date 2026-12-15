import { useEffect, useState } from 'react';
import { getPrices, isAbort } from '@/lib/client-api';
import { cardsOf, type PricesState } from './prices';

const REFRESH_MS = 30_000;

/** Last good fetch, kept across page navigations so the home page paints instantly and only refetches once it is stale. */
let cache: { state: PricesState; at: number } | undefined;

/** Live prices: fetched on mount, every 30 seconds while the tab is visible, and once more when it becomes visible again. */
export function usePrices(): PricesState {
    const [state, setState] = useState<PricesState>(cache?.state ?? { status: 'loading' });
    useEffect(() => {
        let inflight: AbortController | undefined;
        const load = () => {
            inflight?.abort();
            inflight = new AbortController();
            getPrices(inflight.signal).then(
                ({ prices }) => { cache = { state: { status: 'ready', prices }, at: Date.now() }; setState(cache.state); },
                (e: unknown) => { if (!isAbort(e)) setState(s => ({ status: 'error', message: e instanceof Error ? e.message : String(e), last: cardsOf(s) })); },
            );
        };
        const refresh = () => { if (!document.hidden) load(); };
        if (!cache || Date.now() - cache.at >= REFRESH_MS) load();
        const timer = setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); inflight?.abort(); };
    }, []);
    return state;
}
