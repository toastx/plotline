// Browser client for the Rust API: preview and token search work signed out (per-IP limit); /v1/charts and /v1/me need a session.
import type {
    ApiError, ChartListResponse, CreateChartRequest, CreateChartResponse, MeResponse, NewsRequest, NewsResponse, PreviewRequest, PreviewResponse, PricesResponse, SeriesSpec, StatsRequest, StatsResponse, TokenResult, TokenSearchResponse,
} from '@plotline/types';
import { DEV_AUTH, supabase } from './auth.ts';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

/**
 * The only place the session token comes from: `Bearer dev` when NEXT_PUBLIC_DEV_AUTH=1 (override for local dev),
 * otherwise the Supabase access token (refreshed by the SDK when it has expired), or null when signed out.
 */
async function getAccessToken(): Promise<string | null> {
    if (DEV_AUTH) return 'dev';
    return (await supabase()?.auth.getSession())?.data.session?.access_token ?? null;
}

/** A non-2xx API response (or a transport failure, `status` 0) in the API.md error shape. */
export class ApiFailure extends Error {
    readonly reqId?: string;
    /** Present on `token_not_found`: the closest matches. */
    readonly candidates?: TokenResult[];
    /** Present on `token_not_found`: the first unknown name as typed (minus a leading `$`). */
    readonly query?: string;
    /** Present on `rate_limited` and `quota_exceeded`: whole seconds until the call can succeed again. */
    readonly retryAfter?: number;

    constructor(readonly status: number, readonly code: string, message: string, extra: Pick<ApiFailure, 'reqId' | 'candidates' | 'query' | 'retryAfter'> = {}) {
        super(message);
        this.name = 'ApiFailure';
        Object.assign(this, extra);
    }
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/**
 * `anonymous` routes (preview, token search) work without a session: no `Authorization` header is sent when signed out,
 * and a 401 on a sent token (stale or expired session) is retried once without it, so a broken session never blocks a chart.
 */
async function call<T>(path: string, signal: AbortSignal | undefined, json?: unknown, anonymous = false): Promise<T> {
    let token = await getAccessToken();
    if (!token && !anonymous) throw new ApiFailure(401, 'unauthorized', 'Sign in to create charts.');
    for (;;) {
        let res: Response;
        try {
            res = await fetch(API_URL + path, {
                method: json === undefined ? 'GET' : 'POST',
                headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
                body: json === undefined ? undefined : JSON.stringify(json),
                signal,
            });
        } catch (e) {
            if (isAbort(e)) throw e;
            throw new ApiFailure(0, 'network', `Can't reach the API at ${API_URL}. Is it running, and is CORS set to this origin?`);
        }
        if (res.ok) return (await res.json()) as T;
        if (res.status === 401 && token && anonymous) { token = null; continue; }
        const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
        const e = body?.error;
        const header = Number(res.headers.get('Retry-After'));
        throw new ApiFailure(res.status, e?.code ?? 'unknown', e?.message ?? res.statusText, {
            reqId: e?.req_id, candidates: e?.candidates, query: e?.query, retryAfter: e?.retry_after ?? (header > 0 ? header : undefined),
        });
    }
}

export const previewChart = (body: PreviewRequest, signal?: AbortSignal) => call<PreviewResponse>('/v1/charts/preview', signal, body, true);
export const createChart = (body: CreateChartRequest, signal?: AbortSignal) => call<CreateChartResponse>('/v1/charts', signal, body);
export const searchTokens = (q: string, signal?: AbortSignal) =>
    call<TokenSearchResponse>(`/v1/tokens/search?q=${encodeURIComponent(q)}`, signal, undefined, true).then(r => r.results);
/** Live home-page cards. Public: works without a session. */
export const getPrices = (signal?: AbortSignal) => call<PricesResponse>('/v1/prices', signal, undefined, true);
/** Value tiles for the chart's series. Anonymous like previews, and counted against the same per-minute budget. */
export const getStats = (body: StatsRequest, signal?: AbortSignal) => call<StatsResponse>('/v1/charts/stats', signal, body, true);
/** Headlines for the chart's series and range. Anonymous like stats. */
export const getNews = (body: NewsRequest, signal?: AbortSignal) => call<NewsResponse>('/v1/charts/news', signal, body, true);
export const getMe = (signal?: AbortSignal) => call<MeResponse>('/v1/me', signal);
export const listCharts = (cursor?: string | null, signal?: AbortSignal) =>
    call<ChartListResponse>(`/v1/charts?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal);
