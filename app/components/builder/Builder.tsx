"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Info, Share2 } from 'lucide-react';
import type { ChartData, ChartSpec, PreviewRequest, PreviewResponse, TokenResult } from '@plotline/types';
import PlotlineChart from '@/components/charts/PlotlineChart';
import SiteHeader from '@/components/site/SiteHeader';
import { Button, Chip, TokenLogo } from '@/components/ui/core';
import { PromptInput } from '@/components/ui/forms';
import { SignInPopover, useDismiss } from '@/components/ui/overlays';
import { CountdownRing } from '@/components/ui/share';
import { useAccount, useSignIn } from '@/lib/account';
import { LOGIN_CONFIGURED } from '@/lib/auth';
import { ApiFailure, createChart, isAbort, previewChart, searchTokens } from '@/lib/client-api';
import { limitTokens, replaceName, tokensIn, typoVariants } from '@/lib/prompt-fix';
import { MAX_SERIES, dataKey, fitRange, iso, requestSpec, seriesFrom } from '@/lib/spec-edit';
import { ChartSkeleton, StageNote, UnavailableNotice } from './ChartStage';
import ShareSheet, { type Shared } from './ShareSheet';
import SpecChips, { type Edit, type OpenKey } from './SpecChips';

const DEBOUNCE_MS = 500;
const RATE_WAIT_S = 15;            // the API sends no retry hint for the preview limit; wait a fixed breath
const RETRY_STEPS_S = [8, 16, 30]; // self-retry while prices are down

const TITLES: Record<string, string> = {
    invalid_spec: "That spec isn't valid",
    unauthorized: 'Sign in required',
    forbidden: 'Not allowed',
    token_not_found: "Couldn't find that token",
    payment_required: 'Payment required',
};

/** A name the API did not know, with the tokens we offer instead. `chosen` is the one currently charted. */
type Fix = { from: string; options: { label: string; name: string; exact: string }[]; chosen: number };

const toFailure = (e: unknown) => (e instanceof ApiFailure ? e : new ApiFailure(0, 'unknown', e instanceof Error ? e.message : String(e)));
const exactOf = (r: TokenResult) => { const s = seriesFrom(r); return s ? (s.kind === 'onchain' ? s.address : s.id) : undefined; };
const untilUtcMidnight = () => {
    const now = new Date(), next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const m = Math.max(0, Math.round((next - now.getTime()) / 60000));
    return `${Math.floor(m / 60)}h ${m % 60}m`;
};
const sinceDay = (days: number) => { const d = new Date(Date.now() - days * 864e5); return d.toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };
// The keyword fallback in the API needs a $ for a single token, so the starters are written in a form it parses
const STARTER = '$SOL last 90 days';
const SUGGESTIONS = () => [`SOL vs ETH since ${sinceDay(120)}`, `$JUP since ${sinceDay(30)}`, `BONK vs WIF since ${sinceDay(60)}`];

/** Candidate tokens for a name the API rejected: its own candidates, else a search of the likely intended spellings. */
async function optionsFor(f: ApiFailure, signal: AbortSignal): Promise<Fix['options']> {
    const toOptions = (rs: TokenResult[]) => rs.flatMap(r => { const exact = exactOf(r); return exact ? [{ label: r.label, name: r.name, exact }] : []; }).slice(0, 4);
    if (f.candidates?.length) { const o = toOptions(f.candidates); if (o.length) return o; }
    for (const v of typoVariants(f.query ?? '').slice(0, 4)) {
        const o = toOptions(await searchTokens(v, signal));
        if (o.length) return o;
    }
    return [];
}

export default function Builder({ initialPrompt = '', onHome }: { initialPrompt?: string; onHome?: () => void }) {
    const account = useAccount();
    const { auth, me, refreshMe, setSignInOpen } = account;
    const [typed, setTyped] = useState(initialPrompt);
    const [spec, setSpec] = useState<ChartSpec | null>(null);                                    // the editable spec
    const [shown, setShown] = useState<{ spec: ChartSpec; data: ChartData } | null>(null);       // last good preview
    const [previewedKey, setPreviewedKey] = useState('');
    const [warnings, setWarnings] = useState<string[]>([]);
    const [thinking, setThinking] = useState(false);   // a sentence is being turned into a chart
    const [loading, setLoading] = useState(false);     // any preview in flight
    const [error, setError] = useState<ApiFailure | null>(null);
    const [fixes, setFixes] = useState<Fix[]>([]);
    const [suggested, setSuggested] = useState(false);
    const [overflow, setOverflow] = useState<string[]>([]);
    const [maxNote, setMaxNote] = useState(false);
    const [waitUntil, setWaitUntil] = useState(0);
    const [wait, setWait] = useState(0);
    const [down, setDown] = useState<{ attempt: number; at: number } | null>(null);
    const [retryIn, setRetryIn] = useState(0);
    const [daily, setDaily] = useState(false);
    const [open, setOpen] = useState<OpenKey>(null);
    const [edits, setEdits] = useState(0);
    const [shareOpen, setShareOpen] = useState(false);
    const [shareSignIn, setShareSignIn] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [shareError, setShareError] = useState<string | null>(null);
    const [shared, setShared] = useState<Shared | null>(null);
    const [authNotice, setAuthNotice] = useState<string | null>(null);
    const abort = useRef<AbortController | null>(null);
    const lastRun = useRef<(() => void) | null>(null);
    const signIn = useSignIn();
    const shareRef = useDismiss<HTMLDivElement>(shareSignIn, () => setShareSignIn(false));

    // ---------- previews ----------
    const succeed = (r: PreviewResponse, adopt: boolean, sent?: ChartSpec) => {
        setShown({ spec: r.spec, data: r.data });
        setWarnings(r.warnings);
        setPreviewedKey(dataKey(adopt || !sent ? r.spec : sent));
        if (adopt) setSpec(r.spec);
        setError(null);
        setDown(null);
        setLoading(false);
        setThinking(false);
    };
    const failed = (f: ApiFailure, retry: () => void) => {
        setLoading(false);
        setThinking(false);
        if (f.code === 'unauthorized') setSignInOpen(true);
        if (f.code === 'quota_exceeded') { setWaitUntil(Date.now() + RATE_WAIT_S * 1000); setError(null); return; }
        if (f.code === 'upstream_unavailable' || f.code === 'network') {
            setDown(d => ({ attempt: d ? d.attempt + 1 : 0, at: Date.now() }));
            lastRun.current = retry;
            return;
        }
        setError(f);
    };
    const begin = () => {
        abort.current?.abort();
        const ac = new AbortController();
        abort.current = ac;
        setLoading(true);
        setError(null);
        return ac;
    };

    /** The sentence flow: always ends in a chart when it can. Unknown names are fixed with the best candidate, vague input gets a suggestion. */
    const runPrompt = async (text: string, redo?: Fix[]) => {
        const sentence = text.trim();
        if (!sentence) return;
        const ac = begin();
        setThinking(true);
        setTyped(sentence);
        setShared(null);
        setSuggested(false);
        const { prompt: limited, extras } = limitTokens(sentence, MAX_SERIES);
        setOverflow(extras);
        setMaxNote(extras.length > 0);
        lastRun.current = () => runPrompt(sentence, redo);
        let current = redo ? redo.reduce((p, f) => replaceName(p, f.from, f.options[f.chosen].label), limited) : limited;
        const found: Fix[] = redo ?? [];
        try {
            for (let attempt = 0; attempt < 4; attempt++) {
                try {
                    const r = await previewChart({ prompt: current }, ac.signal);
                    setFixes(found);
                    succeed(r, true);
                    return;
                } catch (e) {
                    if (isAbort(e)) return;
                    const f = toFailure(e);
                    if (f.code === 'token_not_found' && f.query && !redo) {
                        const options = await optionsFor(f, ac.signal);
                        if (options.length) { found.push({ from: f.query, options, chosen: 0 }); current = replaceName(current, f.query, options[0].label); continue; }
                    }
                    if (f.code === 'invalid_spec' && tokensIn(sentence).length === 0 && !redo) {
                        // Nothing chartable in the sentence: show a starter chart instead of an error
                        const r = await previewChart({ prompt: STARTER }, ac.signal);
                        setFixes([]);
                        setSuggested(true);
                        succeed(r, true);
                        return;
                    }
                    setFixes(found);
                    failed(f, () => runPrompt(sentence, redo));
                    return;
                }
            }
        } catch (e) {
            if (!isAbort(e)) failed(toFailure(e), () => runPrompt(sentence, redo));
        }
    };

    /** Edits to the spec re-preview with {spec}; cosmetic ones skip the network. */
    const runEdit = async (s: ChartSpec) => {
        const ac = begin();
        const sent = requestSpec(s);
        lastRun.current = () => { void runEdit(s); };
        try {
            succeed(await previewChart({ spec: sent }, ac.signal), false, sent);
        } catch (e) {
            if (!isAbort(e)) failed(toFailure(e), () => { void runEdit(s); });
        }
    };

    const edit: Edit = fn => {
        setSpec(s => (s ? fn(s) : s));
        setShared(null);
        setEdits(n => n + 1);
    };
    useEffect(() => {
        if (!edits || !spec) return;
        if (dataKey(spec) === previewedKey && !error) { setLoading(false); return; }
        const t = setTimeout(() => { void runEdit(spec); }, DEBOUNCE_MS);
        return () => { clearTimeout(t); abort.current?.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [edits]);

    // Choosing another "Did you mean" option re-runs the sentence with that token
    const choose = (fi: number, oi: number) => runPrompt(typed, fixes.map((f, i) => (i === fi ? { ...f, chosen: oi } : f)));

    // ---------- timers ----------
    useEffect(() => {
        if (waitUntil <= Date.now()) { setWait(0); return; }
        const tick = () => { const s = Math.ceil((waitUntil - Date.now()) / 1000); setWait(Math.max(0, s)); if (s <= 0) clearInterval(id); };
        const id = setInterval(tick, 500);
        tick();
        return () => clearInterval(id);
    }, [waitUntil]);
    useEffect(() => {
        if (!down) return;
        const total = RETRY_STEPS_S[Math.min(down.attempt, RETRY_STEPS_S.length - 1)];
        const end = down.at + total * 1000;
        const id = setInterval(() => {
            const s = Math.ceil((end - Date.now()) / 1000);
            setRetryIn(Math.max(0, s));
            if (s <= 0) { clearInterval(id); lastRun.current?.(); }
        }, 500);
        setRetryIn(total);
        return () => clearInterval(id);
    }, [down]);

    // ---------- lifecycle ----------
    useEffect(() => {
        if (initialPrompt.trim()) void runPrompt(initialPrompt);
        const bad = new URLSearchParams(location.search).get('auth_error');
        if (bad) { setAuthNotice(bad); history.replaceState(null, '', '/'); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { sessionStorage.setItem('plotline:prompt', typed); }, [typed]);
    // A request that failed for lack of a session is retried once the user is in; so is a pending Share
    useEffect(() => {
        if (auth.status !== 'in') return;
        if (error?.code === 'unauthorized') lastRun.current?.();
        if (shareSignIn) { setShareSignIn(false); setShareOpen(true); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [auth.status]);

    // ---------- share ----------
    const limit = me?.usage.limit ?? null;
    const dailyReached = daily || (limit !== null && (me?.usage.charts_today ?? 0) >= limit);
    const stale = !!spec && dataKey(spec) !== previewedKey;
    const blocked = !spec || loading || thinking || stale || !!down || !!error || sharing;
    const onShare = () => {
        if (auth.status !== 'in') { setShareSignIn(v => !v); return; }
        setShareError(null);
        setShareOpen(true);
    };
    const create = async (remember: boolean) => {
        if (!spec) return;
        setSharing(true);
        setShareError(null);
        try {
            const r = await createChart({ spec: requestSpec(spec), call: remember });
            setShared({ ...r, title: spec.title, remembered: remember });
            refreshMe();
        } catch (e) {
            const f = toFailure(e);
            if (f.code === 'quota_exceeded') { setDaily(true); setShareOpen(false); refreshMe(); }
            else if (f.code === 'unauthorized') { setShareOpen(false); setSignInOpen(true); }
            else setShareError(f.message);
        } finally {
            setSharing(false);
        }
    };

    // ---------- view ----------
    const chartSpec = useMemo(() => (shown && spec ? { ...shown.spec, variant: spec.variant, theme: spec.theme, title: spec.title } : shown?.spec), [shown, spec?.variant, spec?.theme, spec?.title]); // eslint-disable-line react-hooks/exhaustive-deps
    const miniSeries = useMemo(() => {
        const c = shown?.data.series[0]?.candles ?? [];
        const step = Math.max(1, Math.floor(c.length / 40));
        return [{ name: 'a', values: c.filter((_, i) => i % step === 0).map(k => k[4]), color: '#758BFD' }];
    }, [shown]);
    const tickers = useMemo(() => [...(spec?.series.map(s => s.label) ?? []), ...fixes.map(f => f.options[f.chosen].label)], [spec, fixes]);
    const marks = useMemo(() => fixes.map(f => ({ from: f.from, to: f.options[f.chosen].label })), [fixes]);
    const walletEmpty = !!(spec?.wallet && shown && (shown.data.wallet?.trades.length ?? 0) === 0 && !loading && !thinking);
    const lastAt = shown ? new Date(shown.data.generated_at * 1000).toISOString().slice(11, 16) : undefined;
    const price = shown?.data.stats.last ?? 0;
    const walletToken = spec?.wallet ? spec.series.find(s => s.kind === 'onchain' && s.address === spec.wallet?.token)?.label ?? 'token' : '';

    const widen = () => edit(s => {
        const span = (s.range.to ? Date.parse(s.range.to) : Date.now()) - Date.parse(s.range.from);
        return { ...s, range: fitRange({ ...s.range, from: iso(Date.parse(s.range.from) - span).slice(0, 10) + 'T00:00:00Z' }, 'from') };
    });
    const onPlotClick = (t: number) => {
        edit(s => ({ ...s, annotations: [...s.annotations, { at: iso(t * 1000), label: '' }] }));
        setOpen('notes');
    };

    return (
        <div style={{ minHeight: '100vh', background: 'var(--bg-tint)', color: 'var(--text-primary)' }}>
            <SiteHeader account={account} onHome={onHome} padX={80} maxWidth={1520} />
            <main style={{ width: 1280, maxWidth: '100%', boxSizing: 'border-box', margin: '0 auto', padding: '0 24px 96px', display: 'flex', flexDirection: 'column', gap: 20 }}>
                {authNotice && <div role="alert" className="bld-banner" style={{ color: 'var(--negative)' }}>Sign-in failed. {authNotice}</div>}

                <div className="bld-row">
                    <span />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <PromptInput value={typed} onChange={v => { setTyped(v); setFixes([]); setSuggested(false); }} onSubmit={v => void runPrompt(v)} tickers={tickers} marks={marks}
                            disabled={wait > 0 || (thinking && !spec)} autoFocus={!initialPrompt} />
                        {fixes.length > 0 && !thinking && (
                            <div className="bld-note">
                                <span style={{ color: 'var(--text-secondary)' }}>Charting {spec?.series.map(x => x.label).join(' and ')}. Meant something else?</span>
                                {fixes.map((f, fi) => f.options.length > 1 && (
                                    <span key={f.from} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                                        <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>Did you mean</span>
                                        {f.options.map((o, oi) => <Chip key={o.exact} logo={<TokenLogo symbol={o.label} size={24} />} label={o.label} active={oi === f.chosen} onClick={() => choose(fi, oi)} title={o.name} />)}
                                    </span>
                                ))}
                            </div>
                        )}
                        {suggested && !thinking && (
                            <div className="bld-note">
                                <span style={{ color: 'var(--text-secondary)' }}>Picked one to get you started. Try:</span>
                                {SUGGESTIONS().map(s => <Chip key={s} label={s} onClick={() => void runPrompt(s)} />)}
                            </div>
                        )}
                        {overflow.length > 0 && !thinking && (
                            <div className="bld-note"><span style={{ color: 'var(--text-secondary)' }}>Charted the first {MAX_SERIES} tokens. Left out {overflow.join(', ')}.</span><Chip dashed label={overflow[0]} logo={<TokenLogo symbol={overflow[0]} size={24} />} /></div>
                        )}
                    </div>
                    <div ref={shareRef} style={{ position: 'relative', display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-start', gap: 8, paddingTop: 10 }}>
                        {wait > 0 && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 36, padding: '0 14px', borderRadius: 9999, background: 'var(--surface-2)', font: '500 14px/20px var(--font-sans)', whiteSpace: 'nowrap' }}>
                                <CountdownRing progress={wait / RATE_WAIT_S} size={16} />Too fast. Ready in {wait}s
                            </span>
                        )}
                        {dailyReached ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 14px', borderRadius: 16, background: 'var(--surface-2)', font: '400 13px/18px var(--font-sans)', maxWidth: 240 }}>
                                <Clock size={16} style={{ flexShrink: 0 }} /><span>You&rsquo;ve made {me?.usage.charts_today ?? limit} of {limit ?? '…'} charts today. More in {untilUtcMidnight()}.</span>
                            </span>
                        ) : (
                            <Button variant="primary" size="sm" icon={Share2} disabled={blocked} onClick={onShare}>Share</Button>
                        )}
                        {shareSignIn && (
                            <div style={{ position: 'absolute', right: 0, top: 54, zIndex: 30 }}>
                                <SignInPopover onSelect={signIn.choose} busy={signIn.busy} error={signIn.error} unavailable={!LOGIN_CONFIGURED} />
                            </div>
                        )}
                    </div>
                </div>

                {error && (
                    <div role="alert" className="bld-banner">
                        <strong style={{ fontWeight: 500 }}>{TITLES[error.code] ?? error.code}.</strong> <span style={{ color: 'var(--text-secondary)' }}>{error.message}</span>
                        {error.code === 'unauthorized' && <Button size="sm" variant="primary" style={{ marginLeft: 12 }} onClick={() => setSignInOpen(true)}>Sign in</Button>}
                    </div>
                )}

                {thinking || (!chartSpec && !error) ? (
                    <ChartSkeleton loading={thinking || loading} />
                ) : chartSpec && shown ? (
                    <div style={{ position: 'relative' }}>
                        <div style={{ opacity: down ? 0.3 : loading ? 0.6 : 1, transition: 'opacity var(--dur-state)' }}>
                            <PlotlineChart spec={chartSpec} data={shown.data} wordmark plotHeight={430} tag={suggested ? 'Suggested' : undefined} subtitle={suggested ? 'last 90 days' : undefined}
                                hoverHint="Click to add an annotation" onPlotClick={onPlotClick} />
                        </div>
                        {down && <UnavailableNotice retryIn={retryIn} lastAt={lastAt} onRetry={() => lastRun.current?.()} />}
                        {!down && walletEmpty && spec?.wallet && (
                            <StageNote action="Widen range" onAction={widen}>No {walletToken} trades from <span style={{ fontFamily: 'var(--font-mono)' }}>{spec.wallet.address.slice(0, 4)}…{spec.wallet.address.slice(-4)}</span> in this range.</StageNote>
                        )}
                    </div>
                ) : (
                    <div style={{ position: 'relative' }}><ChartSkeleton loading={false} />{down && <UnavailableNotice retryIn={retryIn} onRetry={() => lastRun.current?.()} />}</div>
                )}

                {spec && (
                    <SpecChips spec={spec} edit={edit} open={open} setOpen={setOpen} miniSeries={miniSeries} maxNote={maxNote} onMaxNote={setMaxNote} />
                )}
                {warnings.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                        {warnings.map(w => <span key={w} className="ui-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-tertiary)' }}><Info size={12} />{w}</span>)}
                    </div>
                )}
            </main>
            {shareOpen && spec && (
                <ShareSheet shared={shared} price={price} busy={sharing} error={shareError} signedIn={auth.status === 'in'} onCreate={create} onClose={() => setShareOpen(false)} />
            )}
        </div>
    );
}
