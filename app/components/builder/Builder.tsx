"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChartData, ChartSpec, MeResponse, PreviewRequest, SeriesSpec, TokenResult } from '@plotline/types';
import MultiLayerCanvas from '@/components/dashboard/MultiLayerCanvas';
import { useAuth } from '@/lib/auth';
import { ApiFailure, createChart, getMe, isAbort, previewChart } from '@/lib/client-api';
import AccountMenu from './AccountMenu';
import MyCharts from './MyCharts';
import SharePanel, { type Created } from './SharePanel';
import SpecEditor, { seriesFrom, type Edit } from './SpecEditor';

const EXAMPLES = ['$BONK vs $WIF since Oct 3, dark', '$SOL last 3 months, light', '$BONK since I called it on Oct 3'];
const DEBOUNCE_MS = 500;

const TITLES: Record<string, string> = {
    quota_exceeded: 'Limit reached',
    invalid_spec: "That spec isn't valid",
    upstream_unavailable: 'Data source unavailable',
    unauthorized: 'Sign in required',
    forbidden: 'Not allowed',
    token_not_found: "Couldn't find that token",
    network: "Can't reach the API",
    payment_required: 'Payment required',
};

// Annotations without a label are still being typed, so they stay local until named
const requestSpec = (s: ChartSpec): ChartSpec => ({ ...s, annotations: s.annotations.filter(a => a.label.trim()) });
// What the server actually computes from: cosmetic fields (variant, theme, title) don't need a round trip
const dataKey = (s: ChartSpec) => { const r = requestSpec(s); return JSON.stringify([r.series, r.range, r.anchor, r.annotations, r.wallet]); };
const toFailure = (e: unknown) => (e instanceof ApiFailure ? e : new ApiFailure(0, 'unknown', e instanceof Error ? e.message : String(e)));

function defaultSpec(prompt: string, series: SeriesSpec): ChartSpec {
    const from = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10) + 'T00:00:00Z';
    return { v: 1, variant: 'heat', title: `${series.label}, last 3 months`, series: [series], range: { from, to: null }, annotations: [], theme: { mode: 'dark', accent: '#4ADE80' }, prompt };
}

const Glyph = () => (
    <svg width="18" height="14" viewBox="0 0 16 12" aria-hidden="true">
        <path d="M1.5 9.5 L6 5 L9 7.5 L14.5 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
);

function ThemeToggle() {
    // The page follows the OS until the user pins a theme here
    useEffect(() => { const t = localStorage.getItem('theme'); if (t) document.documentElement.dataset.theme = t; }, []);
    const flip = () => {
        const el = document.documentElement;
        const dark = el.dataset.theme ? el.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
        el.dataset.theme = dark ? 'light' : 'dark';
        localStorage.setItem('theme', el.dataset.theme);
    };
    return <button type="button" onClick={flip} className="rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-muted hover:text-ink">Light / dark</button>;
}

function Notice({ tone, title, children }: { tone: 'bad' | 'warn'; title?: string; children: React.ReactNode }) {
    return (
        <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm ${tone === 'bad' ? 'border-bad/40 text-bad' : 'border-warn/40 text-warn'}`}>
            {title && <div className="font-medium">{title}</div>}
            <div className="text-ink/80">{children}</div>
        </div>
    );
}

function FailureNotice({ e, onRetry, onCandidate, onSignIn }: { e: ApiFailure; onRetry?: () => void; onCandidate?: (c: TokenResult) => void; onSignIn?: () => void }) {
    return (
        <Notice tone="bad" title={TITLES[e.code] ?? e.code}>
            <p>{e.message}</p>
            {e.candidates && e.candidates.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted">Did you mean</span>
                    {e.candidates.map((c, i) => seriesFrom(c) && (
                        <button key={i} type="button" onClick={() => onCandidate?.(c)} className="rounded-full border border-line bg-field px-3 py-1 text-sm text-ink hover:border-ink">
                            {c.label} <span className="text-muted">{c.name}</span>
                        </button>
                    ))}
                </div>
            )}
            <div className="mt-2 flex items-center gap-3">
                {onRetry && (e.code === 'upstream_unavailable' || e.code === 'network') && (
                    <button type="button" onClick={onRetry} className="rounded-lg border border-line bg-field px-3 py-1 text-xs font-medium text-ink">Retry</button>
                )}
                {onSignIn && e.code === 'unauthorized' && (
                    <button type="button" onClick={onSignIn} className="rounded-lg bg-ink px-3 py-1 text-xs font-medium text-paper">Sign in</button>
                )}
                {e.reqId && <span className="font-mono text-[10.5px] text-muted">ref {e.reqId}</span>}
            </div>
        </Notice>
    );
}

export default function Builder() {
    const [prompt, setPrompt] = useState('');
    const [spec, setSpec] = useState<ChartSpec | null>(null);                        // the editable spec
    const [shown, setShown] = useState<{ spec: ChartSpec; data: ChartData } | null>(null); // last successful preview
    const [previewedKey, setPreviewedKey] = useState('');
    const [warnings, setWarnings] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<ApiFailure | null>(null);
    const [actionError, setActionError] = useState<ApiFailure | null>(null);
    const [creating, setCreating] = useState<'link' | 'call' | null>(null);
    const [created, setCreated] = useState<Created | null>(null);
    const [edits, setEdits] = useState(0);
    const auth = useAuth();
    const [me, setMe] = useState<MeResponse | null>(null);
    const [signInOpen, setSignInOpen] = useState(false);
    const [chartsOpen, setChartsOpen] = useState(false);
    const [authNotice, setAuthNotice] = useState<string | null>(null);
    const abort = useRef<AbortController | null>(null);
    const lastRequest = useRef<{ body: PreviewRequest; adopt: boolean } | null>(null);

    // Each preview cancels the previous one. `adopt` takes the server's spec (prompt flow); edits keep the local one.
    const run = async (body: PreviewRequest, adopt: boolean) => {
        abort.current?.abort();
        const ac = new AbortController();
        abort.current = ac;
        lastRequest.current = { body, adopt };
        setLoading(true);
        setError(null);
        try {
            const r = await previewChart(body, ac.signal);
            setShown({ spec: r.spec, data: r.data });
            setWarnings(r.warnings);
            setPreviewedKey(dataKey(adopt || !body.spec ? r.spec : body.spec));
            if (adopt) setSpec(r.spec);
            setLoading(false);
        } catch (e) {
            if (isAbort(e)) return;
            const f = toFailure(e);
            if (f.code === 'unauthorized') setSignInOpen(true);
            setError(f);
            setLoading(false);
        }
    };

    const submit = (text: string) => {
        const p = text.trim();
        if (!p) return;
        setPrompt(p);
        setCreated(null);
        setActionError(null);
        run({ prompt: p }, true);
    };

    // Token not found. With `query` (the name that failed) swap the pick into the prompt, keeping the rest of the
    // sentence. A mint address or CoinGecko id resolves exactly. Without `query`, start from defaults with the token.
    const fixWithCandidate = (c: TokenResult, failed: ApiFailure) => {
        const s = seriesFrom(c);
        if (!s) return;
        if (failed.query) {
            const exact = s.kind === 'onchain' ? s.address : s.id;
            const next = prompt.replace(new RegExp(`\\$?${failed.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), exact);
            if (next !== prompt) { setPrompt(next); run({ prompt: next }, true); return; }
        }
        run({ spec: defaultSpec(prompt, s) }, true);
    };

    const edit: Edit = fn => {
        setSpec(s => (s ? fn(s) : s));
        setCreated(null);
        setActionError(null);
        setEdits(n => n + 1);
    };

    // Debounced re-preview on edits that change what the server computes
    useEffect(() => {
        if (!edits || !spec) return;
        if (dataKey(spec) === previewedKey && !error) { setLoading(false); return; }
        const t = setTimeout(() => run({ spec: requestSpec(spec) }, false), DEBOUNCE_MS);
        return () => { clearTimeout(t); abort.current?.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [edits]);

    const refreshMe = () => { getMe().then(setMe).catch(() => setMe(null)); };
    // Plan + usage follow the session; a failed preview for lack of a session is retried once the user is in
    useEffect(() => {
        if (auth.status !== 'in') { setMe(null); return; }
        refreshMe();
        if (error?.code === 'unauthorized' && lastRequest.current) run(lastRequest.current.body, lastRequest.current.adopt);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [auth.status]);

    // OAuth leaves the page: keep the typed prompt across the round trip and surface a failed return
    useEffect(() => {
        const saved = sessionStorage.getItem('plotline:prompt');
        if (saved) setPrompt(saved);
        const failed = new URLSearchParams(location.search).get('auth_error');
        if (failed) { setAuthNotice(failed); history.replaceState(null, '', '/'); }
    }, []);
    useEffect(() => { sessionStorage.setItem('plotline:prompt', prompt); }, [prompt]);

    const create = async (call: boolean) => {
        if (!spec) return;
        setCreating(call ? 'call' : 'link');
        setActionError(null);
        try {
            setCreated({ ...(await createChart({ spec: requestSpec(spec), call })), called: call || spec.anchor?.kind === 'called', title: spec.title });
            refreshMe();
        } catch (e) {
            const f = toFailure(e);
            if (f.code === 'unauthorized') setSignInOpen(true);
            setActionError(f);
        } finally {
            setCreating(null);
        }
    };

    // Variant, theme and title apply instantly on top of the last fetched data
    const chartSpec = useMemo(
        () => (shown && spec ? { ...shown.spec, variant: spec.variant, theme: spec.theme, title: spec.title } : shown?.spec),
        [shown, spec?.variant, spec?.theme, spec?.title], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const stale = !!spec && dataKey(spec) !== previewedKey;
    const blocked = !spec || loading || stale || !!error || !!creating;
    const chartBorder = chartSpec?.theme.mode === 'light' ? '#E6E6E9' : '#1F2023';

    return (
        <div className="mx-auto flex min-h-screen w-full max-w-[1280px] flex-col gap-5 px-5 py-5 lg:px-8">
            <header className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Glyph />plotline</div>
                <div className="flex items-center gap-2">
                    <AccountMenu auth={auth} me={me} open={signInOpen} onOpen={setSignInOpen} onMyCharts={() => setChartsOpen(true)} />
                    <ThemeToggle />
                </div>
            </header>
            {authNotice && <Notice tone="bad" title="Sign-in failed">{authNotice}</Notice>}

            <div className={`grid items-start gap-5 ${spec ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
                <main className="flex min-w-0 flex-col gap-4">
                    <form onSubmit={e => { e.preventDefault(); submit(prompt); }} className="flex gap-2 rounded-2xl border border-line bg-panel p-2">
                        <input value={prompt} onChange={e => setPrompt(e.target.value)} autoFocus aria-label="Describe a chart"
                            placeholder="BONK vs WIF since March, mark the Coinbase listing, dark theme"
                            className="min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-muted" />
                        <button type="submit" disabled={!prompt.trim() || (loading && !spec)} className="rounded-xl bg-ink px-5 py-2.5 text-sm font-medium text-paper hover:opacity-85 disabled:opacity-40">Plot it</button>
                    </form>
                    {!spec && !error && (
                        <div className="flex flex-wrap gap-2">
                            {EXAMPLES.map(x => <button key={x} type="button" onClick={() => submit(x)} className="rounded-full border border-line px-3.5 py-1.5 text-sm text-muted hover:text-ink">{x}</button>)}
                        </div>
                    )}

                    {chartSpec && shown ? (
                        <div className="relative h-[min(560px,62vh)] overflow-hidden rounded-2xl border" style={{ borderColor: chartBorder }}>
                            <div className={`h-full transition-opacity ${loading ? 'opacity-60' : ''}`}>
                                <MultiLayerCanvas embed spec={chartSpec} data={shown.data} wordmark />
                            </div>
                            {loading && <div className="absolute right-4 top-4 rounded-full bg-ink px-3 py-1 text-xs font-medium text-paper">Updating</div>}
                        </div>
                    ) : (
                        <div className="grid h-[min(560px,62vh)] place-items-center rounded-2xl border border-dashed border-line text-sm text-muted">
                            {loading ? 'Plotting' : 'Describe a chart above and it appears here.'}
                        </div>
                    )}

                    {error && <FailureNotice e={error} onSignIn={() => setSignInOpen(true)} onCandidate={c => fixWithCandidate(c, error)} onRetry={() => lastRequest.current && run(lastRequest.current.body, lastRequest.current.adopt)} />}
                    {warnings.map((w, i) => <Notice key={i} tone="warn">{w}</Notice>)}

                    {spec && (
                        <div className="flex flex-wrap items-center gap-3">
                            <button type="button" disabled={blocked} onClick={() => create(false)} className="rounded-full bg-ink px-6 py-3 text-sm font-medium text-paper hover:opacity-85 disabled:opacity-40">
                                {creating === 'link' ? 'Creating' : 'Create link'}
                            </button>
                            <button type="button" disabled={blocked} onClick={() => create(true)} className="rounded-full border border-ink px-6 py-3 text-sm font-medium hover:bg-field disabled:opacity-40">
                                {creating === 'call' ? 'Calling' : 'Call it'}
                            </button>
                            <span className="text-xs text-muted">Call it stamps the price right now. It can&rsquo;t be backdated.</span>
                        </div>
                    )}
                    {actionError && <FailureNotice e={actionError} onSignIn={() => setSignInOpen(true)} />}
                    {created && <SharePanel created={created} />}
                </main>

                {spec && <SpecEditor spec={spec} edit={edit} />}
            </div>
            <MyCharts open={chartsOpen} onClose={() => setChartsOpen(false)} />
        </div>
    );
}
