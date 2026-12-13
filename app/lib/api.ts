// Server-only client for the Rust API's internal gate (GET /internal/charts/:id[/data]).
import 'server-only';
import { cache } from 'react';
import { io } from 'next/cache';
import { notFound } from 'next/navigation';
import type { ApiError, ChartData, InternalChartResponse } from '@plotline/types';

/** Any non-404 failure from the Rust API, with the error shape from API.md mapped onto fields. */
export class PlotlineApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly reqId: string,
        options?: ErrorOptions,
    ) {
        super(message, options);
        this.name = 'PlotlineApiError';
    }
}

function env(name: 'API_URL' | 'INTERNAL_API_KEY') {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set (see app/.env.example)`);
    return v;
}

/** GET an internal route. 404 -> notFound(); anything else non-2xx throws PlotlineApiError. `reqId` is forwarded as X-Request-Id (one is minted if absent). */
async function get<T>(path: string, reqId?: string): Promise<T> {
    if (!reqId) { await io(); reqId = crypto.randomUUID(); } // io(): fresh per request, not frozen into a static shell
    let res: Response;
    try {
        res = await fetch(env('API_URL') + path, { headers: { 'X-Internal-Key': env('INTERNAL_API_KEY'), 'X-Request-Id': reqId }, cache: 'no-store' });
    } catch (cause) {
        throw new PlotlineApiError(503, 'upstream_unavailable', 'Rust API unreachable', reqId, { cause });
    }
    if (res.ok) return (await res.json()) as T;
    if (res.status === 404) notFound();
    const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
    throw new PlotlineApiError(res.status, body?.error?.code ?? 'unknown', body?.error?.message ?? res.statusText, body?.error?.req_id ?? reqId);
}

export const getChart = (id: string, reqId?: string) => get<InternalChartResponse>(`/internal/charts/${encodeURIComponent(id)}`, reqId);
export const getChartData = (id: string, reqId?: string) => get<ChartData>(`/internal/charts/${encodeURIComponent(id)}/data`, reqId);

// React.cache dedupes within one server render, so generateMetadata and the page share a single call each
export const getChartOnce = cache((id: string) => getChart(id));
export const getChartDataOnce = cache((id: string) => getChartData(id));
