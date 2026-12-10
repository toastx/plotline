import { useEffect, useState } from 'react';
import { getPrices, isAbort } from '@/lib/client-api';
import { cardsOf, type PricesState } from './prices';

const REFRESH_MS = 30_000;

/** Live prices: fetched on mount, every 30 seconds while the tab is visible, and once more when it becomes visible again. */
export function usePrices(): PricesState {
    const [state, setState] = useState<PricesState>({ status: 'loading' });
    useEffect(() => {
        let inflight: AbortController | undefined;
        const load = () => {
            inflight?.abort();
            inflight = new AbortController();
            getPrices(inflight.signal).then(
                ({ prices }) => setState({ status: 'ready', prices }),
                (e: unknown) => { if (!isAbort(e)) setState(s => ({ status: 'error', message: e instanceof Error ? e.message : String(e), last: cardsOf(s) })); },
            );
        };
        const refresh = () => { if (!document.hidden) load(); };
        load();
        const timer = setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); inflight?.abort(); };
    }, []);
    return state;
}
