"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Info, Link as LinkIcon, PanelLeft, Plus } from 'lucide-react';
import { useWallet } from '@solana/wallet-adapter-react';
import type { ChartData, ChartSpec, PreviewResponse, SeriesSpec, View } from '@plotline/types';
import MultiLayerCanvas from '@/components/dashboard/MultiLayerCanvas';
import SiteHeader from '@/components/site/SiteHeader';
import { Button, Chip, TokenLogo } from '@/components/ui/core';
import { PromptInput } from '@/components/ui/forms';
import { CountdownRing } from '@/components/ui/share';
import { useAccount } from '@/lib/account';
import { ApiFailure, createChart, isAbort, previewChart } from '@/lib/client-api';
import { limitTokens, replaceName, tokensIn } from '@/lib/prompt-fix';
import { MAX_SERIES, dataKey, describeToken, fitRange, iso, noteIndices, requestSpec, seriesFrom, setAside } from '@/lib/spec-edit';
import { ChartSkeleton, StageError, StageNote, UnavailableNotice } from './ChartStage';
import ShareSheet, { type Shared } from './ShareSheet';
import { RATIO } from '@/lib/charts/layout';
import AnnotationsDrawer, { type NoteView } from './AnnotationsDrawer';
import SpecChips, { type Edit, type OpenKey } from './SpecChips';
import StatPanes from './StatPanes';
import StatsStrip, { MAX_PANES, type HoverMode } from './StatsStrip';
import type { StatKey, Tile } from './stats';
import { useStats } from './useStats';

const DEBOUNCE_MS = 500;
// Home -> chart: the skeleton is shown at least this long (no flash on a fast answer), then the steps finish, then the chart crossfades in
const MIN_SKELETON_MS = 400;
const FINISH_MS = 360;
const ARRIVE_MS = 1500; // how long the arrival animation classes stay on the chart
const RETRY_STEPS_S = [8, 16, 30]; // self-retry while prices are down

const TITLES: Record<string, string> = {
    invalid_spec: "That spec isn't valid",
    unauthorized: 'Sign in required',
    forbidden: 'Not allowed',
    token_not_found: "Couldn't find that token",
    payment_required: 'Payment required',
};

/** A name the API did not know, with its candidates. `chosen` is the one currently charted; `at` is the name's position among the sentence's tokens. */
type Fix = { from: string; at: number; options: { label: string; name: string; detail: string; series: SeriesSpec }[]; chosen: number };

const toFailure = (e: unknown) => (e instanceof ApiFailure ? e : new ApiFailure(0, 'unknown', e instanceof Error ? e.message : String(e)));
const sinceDay = (days: number) => { const d = new Date(Date.now() - days * 864e5); return d.toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };
// The keyword fallback in the API needs a $ for a single lowercase token, so the starters are written in a form it parses
const STARTER = '$SOL last 90 days';
const SUGGESTIONS = () => [`SOL vs ETH since ${sinceDay(120)}`, `$JUP since ${sinceDay(30)}`, `BONK vs WIF since ${sinceDay(60)}`];

/** The API's candidates for a rejected name, best first. Several can share a label, so each keeps its name, network and rank. */
const optionsFor = (f: ApiFailure): Fix['options'] =>
    (f.candidates ?? []).flatMap(r => { const series = seriesFrom(r); return series ? [{ label: r.label, name: r.name, detail: describeToken(r), series }] : []; });

/** What stands for a chosen candidate inside the sentence: its mint when it has one, else its label (coins are swapped in afterwards). */
const nameFor = (o: Fix['options'][number]) => (o.series.kind === 'onchain' ? o.series.address : o.label);

/** Two coins can share a label, and a coin has no name the sentence parser accepts, so chosen coins are swapped into the parsed spec. */
async function withChosenCoins(r: PreviewResponse, fixes: Fix[], signal: AbortSignal): Promise<PreviewResponse> {
    const swaps = fixes.filter(f => f.options[f.chosen].series.kind === 'coin' && r.spec.series[f.at]);
    if (!swaps.length) return r;
    const series = [...r.spec.series];
    for (const f of swaps) series[f.at] = f.options[f.chosen].series;
    return previewChart({ spec: requestSpec({ ...r.spec, series }) }, signal);
}

/** Where the home prompt was, so the builder's prompt bar can glide up from it. */
export type FlipFrom = { left: number; top: number; width: number; height: number };

export default function Builder({ initialPrompt = '', onHome, flipFrom }: { initialPrompt?: string; onHome?: () => void; flipFrom?: FlipFrom }) {
    const account = useAccount();
    const { auth, me, refreshMe, setSignInOpen } = account;
    const { publicKey } = useWallet();
    const connectedWallet = publicKey?.toBase58() ?? me?.wallet ?? undefined;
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
    const [waitTotal, setWaitTotal] = useState(1);   // seconds the API asked us to wait (rate_limited)
    const [down, setDown] = useState<{ attempt: number; at: number } | null>(null);
    const [retryIn, setRetryIn] = useState(0);
    const [open, setOpen] = useState<OpenKey>(null);
    const [noteView, setNoteView] = useState<NoteView>(null);   // the annotation open in the drawer
    useEffect(() => { if (open !== 'notes') setNoteView(null); }, [open]);
    const [edits, setEdits] = useState(0);
    const [statsOn, setStatsOn] = useState(true);
    const [panes, setPanes] = useState<StatKey[]>([]);
    const [statHover, setStatHover] = useState<{ tile: Tile; mode: HoverMode } | null>(null);
    const stats = useStats(spec, statsOn || panes.length > 0);
    const [shareOpen, setShareOpen] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [shareError, setShareError] = useState<string | null>(null);
    const [shared, setShared] = useState<Shared | null>(null);
    const locked = !!shared;   // a shared chart is saved: nothing edits it, a new chart starts from scratch
    const lockStyle = locked ? { filter: 'opacity(0.5)' } : undefined;
    const [authNotice, setAuthNotice] = useState<string | null>(null);
    const [arrived, setArrived] = useState(false);       // the answer is in; the skeleton's steps are finishing
    const [entered, setEntered] = useState(false);       // everything under the prompt has risen in
    const [skelOut, setSkelOut] = useState(false);      // arrival window: skeleton overlay fading out over the new chart
    const [skelFade, setSkelFade] = useState(false);
    const [chartIn, setChartIn] = useState(false);
    const abort = useRef<AbortController | null>(null);
    const thinkAt = useRef(0);
    const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
    const promptForm = useRef<HTMLFormElement>(null);
    const belowRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<(() => View | undefined) | null>(null);   // what the card is showing, saved with the link
    const fitRef = useRef<HTMLDivElement>(null);
    const lastRun = useRef<(() => void) | null>(null);

    // The stats strip below the card is as wide as the card, which depends on the height left for it: published as a variable
    useEffect(() => {
        const below = belowRef.current, fit = fitRef.current;
        if (!below || !fit) return;
        const ro = new ResizeObserver(() => below.style.setProperty('--card-w', `${fit.offsetWidth}px`));
        ro.observe(fit);
        return () => ro.disconnect();
    }, []);

    // The prompt bar starts where the home prompt was and glides to its place; the rest rises in behind it
    useLayoutEffect(() => {
        const el = promptForm.current;
        if (!flipFrom || !el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        el.style.transition = 'none';
        el.style.transform = ''; // measure the resting position (a previous run of this effect, e.g. Strict Mode, may have offset it)
        const to = el.getBoundingClientRect();
        const dx = flipFrom.left + flipFrom.width / 2 - (to.left + to.width / 2), dy = flipFrom.top + flipFrom.height / 2 - (to.top + to.height / 2);
        el.style.transition = 'none';
        el.style.transformOrigin = 'center';
        el.style.zIndex = '40'; // above the landing while it fades
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${flipFrom.width / to.width})`;
        el.getBoundingClientRect();
        const raf = requestAnimationFrame(() => { el.style.transition = 'transform var(--dur-glide) var(--ease-enter)'; el.style.transform = ''; });
        const done = setTimeout(() => { el.style.zIndex = ''; el.style.transition = ''; }, 800);
        return () => { cancelAnimationFrame(raf); clearTimeout(done); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { const r = requestAnimationFrame(() => setEntered(true)); return () => cancelAnimationFrame(r); }, []);
    useEffect(() => () => timers.current.forEach(clearTimeout), []);
    const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };

    /** The answer is in. Keep the skeleton up for its minimum time, let the steps finish, then crossfade to the chart and draw the line in. */
    const reveal = () => {
        setArrived(true);
        const wait = Math.max(0, MIN_SKELETON_MS - (Date.now() - thinkAt.current)) + FINISH_MS;
        later(() => {
            setThinking(false);
            setArrived(false);
            setSkelOut(true);
            setSkelFade(false);
            setChartIn(false);
            requestAnimationFrame(() => requestAnimationFrame(() => { setChartIn(true); setSkelFade(true); }));
            later(() => { setSkelOut(false); setSkelFade(false); }, ARRIVE_MS);
        }, wait);
    };

    // ---------- previews ----------
    const adoptSpec = (s: ChartSpec): ChartSpec => (s.theme.accent.toUpperCase() === '#4ADE80' ? { ...s, theme: { ...s.theme, accent: '#758BFD' } } : s);
    const succeed = (r: PreviewResponse, adopt: boolean, sent?: ChartSpec) => {
        setShown({ spec: r.spec, data: r.data });
        setWarnings(r.warnings);
        setPreviewedKey(dataKey(adopt || !sent ? r.spec : sent));
        if (adopt) {
            const first = r.spec.series[0];
            const base = adoptSpec(r.spec);
            if (connectedWallet && !base.wallet && first) {
                setSpec({ ...base, wallet: { address: connectedWallet, token: first.kind === 'onchain' ? first.address : first.id } });
                setEdits(n => n + 1);
            } else {
                setSpec(base);
            }
        }
        setError(null);
        setDown(null);
        setLoading(false);
        if (adopt) reveal(); else setThinking(false);
    };
    const failed = (f: ApiFailure, retry: () => void) => {
        setLoading(false);
        setThinking(false);
        setArrived(false);
        if (f.code === 'unauthorized') setSignInOpen(true);
        if (f.code === 'rate_limited') {
            // Per-minute preview limit: count down the API's own retry_after, then run the same request again
            const secs = f.retryAfter ?? 1;
            lastRun.current = retry;
            setWaitTotal(secs);
            setWaitUntil(Date.now() + secs * 1000);
            setError(null);
            return;
        }
        if (f.code === 'upstream_unavailable' || f.code === 'network') {
            setDown(d => ({ attempt: d ? d.attempt + 1 : 0, at: Date.now() }));
            lastRun.current = retry;
            return;
        }
        setError(f);
    };
    const begin = () => {
        timers.current.forEach(clearTimeout);
        timers.current = [];
        setArrived(false);
        setSkelOut(false);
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
        thinkAt.current = Date.now();
        setTyped(sentence);
        setShared(null);
        setSuggested(false);
        setPanes([]);
        setStatHover(null);
        const { prompt: limited, extras } = limitTokens(sentence, MAX_SERIES);
        setOverflow(extras);
        setMaxNote(extras.length > 0);
        lastRun.current = () => runPrompt(sentence, redo);
        const nameOf = (f: Fix) => nameFor(f.options[f.chosen]);
        let current = redo ? redo.reduce((p, f) => replaceName(p, f.from, nameOf(f)), limited) : limited;
        const found: Fix[] = redo ?? [];
        try {
            for (let attempt = 0; attempt < 4; attempt++) {
                try {
                    const r = await withChosenCoins(await previewChart({ prompt: current }, ac.signal), found, ac.signal);
                    setFixes(found);
                    succeed(r, true);
                    return;
                } catch (e) {
                    if (isAbort(e)) return;
                    const f = toFailure(e);
                    if (f.code === 'token_not_found' && f.query && !redo) {
                        // The API's best candidate is charted right away; the others are offered as "Did you mean"
                        const options = optionsFor(f);
                        const at = tokensIn(current).findIndex(t => t.text.replace(/^\$/, '').toLowerCase() === f.query?.toLowerCase());
                        if (options.length && at >= 0) { const fix = { from: f.query, at, options, chosen: 0 }; found.push(fix); current = replaceName(current, f.query, nameOf(fix)); continue; }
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
        if (locked) return;
        setSpec(s => (s ? fn(s) : s));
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
        const tick = () => { const s = Math.ceil((waitUntil - Date.now()) / 1000); setWait(Math.max(0, s)); if (s <= 0) { clearInterval(id); lastRun.current?.(); } };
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
    // A request that failed for lack of a session is retried once the user is in
    useEffect(() => {
        if (auth.status !== 'in') return;
        if (error?.code === 'unauthorized') lastRun.current?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [auth.status]);

    // ---------- share ----------
    const stale = !!spec && dataKey(spec) !== previewedKey;
    const blocked = !spec || loading || thinking || stale || !!down || !!error || sharing;
    const onShare = () => {
        setShareError(null);
        setShareOpen(true);
    };
    const create = async (remember: boolean) => {
        if (!spec) return;
        setSharing(true);
        setShareError(null);
        try {
            const r = await createChart({ spec: { ...requestSpec(spec), view: viewRef.current?.() }, call: remember });
            setShared({ ...r, title: spec.title, remembered: remember });
            refreshMe();
        } catch (e) {
            const f = toFailure(e);
            if (f.code === 'unauthorized') { setShareOpen(false); setSignInOpen(true); }
            else setShareError(f.message);
        } finally {
            setSharing(false);
        }
    };

    // ---------- view ----------
    const chartSpec = useMemo(() => (shown && spec ? { ...shown.spec, variant: spec.variant, theme: spec.theme, title: spec.title, aside: spec.aside, aspect: spec.aspect } : shown?.spec), [shown, spec?.variant, spec?.theme, spec?.title, spec?.aside, spec?.aspect]); // eslint-disable-line react-hooks/exhaustive-deps
    const tickers = useMemo(() => [...(spec?.series.map(s => s.label) ?? []), ...fixes.map(f => f.options[f.chosen].label)], [spec, fixes]);
    const marks = useMemo(() => fixes.map(f => ({ from: f.from, to: f.options[f.chosen].label })), [fixes]);
    const guess = useMemo(() => tokensIn(typed).slice(0, MAX_SERIES).map(t => t.text.replace(/^\$/, '').toUpperCase()), [typed]);
    const notesOpen = open === 'notes' && !locked && !thinking && !!chartSpec && !!shown;   // the drawer is beside the card: the stage makes room
    const hasNotes = (fixes.length > 0 || suggested || overflow.length > 0) && !thinking;
    const slotOpen = hasNotes;
    const walletEmpty = !!(spec?.wallet && shown && shown.data.wallet !== undefined && shown.data.wallet.trades.length === 0 && !loading && !thinking);
    const lastAt = shown ? new Date(shown.data.generated_at * 1000).toISOString().slice(11, 16) : undefined;
    const prices = shown?.data.series.map(s => ({ label: s.label, price: s.candles[s.candles.length - 1][4] })) ?? [];
    const walletToken = spec?.wallet ? spec.series.find(s => (s.kind === 'onchain' ? s.address : s.id) === spec.wallet?.token)?.label ?? 'token' : '';

    const widen = () => edit(s => {
        const span = (s.range.to ? Date.parse(s.range.to) : Date.now()) - Date.parse(s.range.from);
        return { ...s, range: fitRange({ ...s.range, from: iso(Date.parse(s.range.from) - span).slice(0, 10) + 'T00:00:00Z' }, 'from') };
    });
    const onPlotClick = (t: number) => {
        setNoteView(spec?.annotations.length ?? 0);   // the new, still unnamed note opens to be written
        edit(s => ({ ...s, annotations: [...s.annotations, { at: iso(t * 1000), label: '' }] }));
        setOpen('notes');
    };
    const onNoteClick = (note: { label: string; t: number }) => {
        const [i] = spec ? noteIndices(spec, [note]) : [];
        if (i === undefined) return;
        setNoteView(i);
        setOpen('notes');
    };

    const togglePane = (k: StatKey) => setPanes(p => (p.includes(k) ? p.filter(x => x !== k) : p.length < MAX_PANES ? [...p, k] : p));
    const comparePrompt = (t: Tile) => {
        const syms = spec?.series.map(s => s.label) ?? [];
        return syms.length > 1 ? `${syms.join(' vs ')} ${t.query}` : `$${syms[0] ?? 'SOL'} ${t.query}`;
    };

    const editable = locked ? {} : {
        hoverHint: 'Click to add an annotation', onPlotClick, onNoteClick,
        onTitleChange: (title: string) => edit(s => ({ ...s, title })),
    };

    return (
        <div className="bld-page">
            <SiteHeader account={account} onHome={onHome} padX="clamp(16px, 5.5vw, 80px)" maxWidth="max(1520px, 75vw)" />
            <main className="bld-main">
                {authNotice && <div role="alert" className="bld-banner" style={{ color: 'var(--negative)' }}>Sign-in failed. {authNotice}</div>}

                <div className="bld-row">
                    <span />
                    <div inert={locked} style={{ display: 'flex', flexDirection: 'column', ...lockStyle }}>
                        <PromptInput value={statHover ? '' : typed} placeholder={statHover ? (statHover.mode === 'add' ? `Add ${statHover.tile.query} to this chart` : comparePrompt(statHover.tile)) : undefined}
                            onChange={v => { setTyped(v); setFixes([]); setSuggested(false); }} onSubmit={v => void runPrompt(v)} tickers={tickers} marks={marks} formRef={promptForm}
                            disabled={wait > 0 || (thinking && !spec)} autoFocus={!initialPrompt} />
                        {/* Corrections / suggestions open smoothly under the prompt; the common case (none) leaves the chart exactly where the skeleton was */}
                        <div style={{ display: 'grid', gridTemplateRows: slotOpen ? '1fr' : '0fr', marginTop: slotOpen ? 12 : 0, transition: 'grid-template-rows var(--dur-xfade) var(--ease-state), margin-top var(--dur-xfade) var(--ease-state)' }}>
                            <div style={{ overflow: 'hidden', minHeight: 0 }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, justifyContent: 'center' }}>
                        {fixes.length > 0 && !thinking && (
                            <div className="bld-note">
                                <span style={{ color: 'var(--text-secondary)' }}>Charting {spec?.series.map(x => x.label).join(' and ')}. Meant something else?</span>
                                {fixes.map((f, fi) => f.options.length > 1 && (
                                    <span key={f.from} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                                        <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>Did you mean</span>
                                        {f.options.map((o, oi) => <Chip key={`${o.label}-${o.name}`} logo={<TokenLogo symbol={o.label} size={24} />} label={`${o.name}${o.detail ? ` · ${o.detail}` : ''}`} active={oi === f.chosen} onClick={() => choose(fi, oi)} title={`${o.label} · ${o.name}`} />)}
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
                            </div>
                        </div>
                    </div>
                    <div className="bld-share">
                        {wait > 0 && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 36, padding: '0 14px', borderRadius: 9999, background: 'var(--surface-2)', font: '500 14px/20px var(--font-sans)', whiteSpace: 'nowrap' }}>
                                <CountdownRing progress={wait / waitTotal} size={16} />Too fast. Ready in {wait}s
                            </span>
                        )}
                        {locked && onHome && <Button variant="secondary" size="sm" icon={Plus} onClick={onHome}>New chart</Button>}
                        <Button variant="secondary" size="sm" icon={PanelLeft} disabled={!spec || locked} onClick={() => setOpen(o => (o === 'style' ? null : 'style'))}>Open in editor</Button>
                        <Button variant="primary" size="sm" icon={LinkIcon} disabled={blocked} onClick={onShare}>Create link</Button>
                    </div>
                </div>

                <div ref={belowRef} className="bld-below" data-in={entered || undefined}>
                {/* The stage takes the height the rest leaves; the fit box is the card, as large as fits both ways at the chart's aspect */}
                <div className="bld-stage" data-notes={notesOpen || undefined} style={{ '--ratio': RATIO[spec?.aspect ?? '16:9'] } as CSSProperties}>
                <div ref={fitRef} className="bld-fit">
                {thinking || (!chartSpec && !error) ? (
                    <ChartSkeleton loading={thinking || loading} done={arrived} tokens={guess} found={arrived && shown ? shown.spec.series.map(x => x.label) : []} />
                ) : chartSpec && shown ? (
                    <>
                        <div className={skelOut ? 'bld-arrive' : undefined} data-in={chartIn || undefined} style={{ position: 'absolute', inset: 0 }}>
                            <div style={{ height: '100%', opacity: down ? 0.3 : loading ? 0.6 : 1, transition: 'opacity var(--dur-state)' }}>
                                <MultiLayerCanvas spec={chartSpec} data={shown.data} wordmark tag={suggested ? 'Suggested' : undefined} subtitle={suggested ? 'last 90 days' : undefined}
                                    animateIn={skelOut} maxWidth="none" viewRef={viewRef} {...editable}
                                    belowPlot={spec ? <StatPanes panes={panes} stats={stats} spec={spec} data={shown.data} onRemove={togglePane} /> : undefined} />
                            </div>
                            {spec && <AnnotationsDrawer open={notesOpen} spec={spec} data={shown.data} edit={edit} onClose={() => setOpen(null)} view={noteView} onView={setNoteView} />}
                        </div>
                        {skelOut && <div className="bld-skel-out" data-out={skelFade || undefined}><ChartSkeleton complete loading={false} found={shown.spec.series.map(x => x.label)} /></div>}
                        {down && <UnavailableNotice retryIn={retryIn} lastAt={lastAt} onRetry={() => lastRun.current?.()} />}
                        {!down && !locked && walletEmpty && spec?.wallet && (
                            <StageNote action="Widen range" onAction={widen}>No {walletToken} trades from <span style={{ fontFamily: 'var(--font-mono)' }}>{spec.wallet.address.slice(0, 4)}…{spec.wallet.address.slice(-4)}</span> in this range.</StageNote>
                        )}
                    </>
                ) : (
                    <><ChartSkeleton loading={false} />{down && <UnavailableNotice retryIn={retryIn} onRetry={() => lastRun.current?.()} />}{!down && error && <StageError title={TITLES[error.code] ?? error.code} message={error.message} onSignIn={error.code === 'unauthorized' ? () => setSignInOpen(true) : undefined} />}</>
                )}
                </div>
                </div>
                {chartSpec && shown && !thinking && !down && error && <div className="bld-banner" role="alert"><strong style={{ fontWeight: 500 }}>{TITLES[error.code] ?? error.code}.</strong> <span style={{ color: 'var(--text-secondary)' }}>{error.message}</span></div>}

                {statsOn && spec && shown && !thinking && (
                    <StatsStrip state={stats} seriesCount={spec.series.length} panes={panes} onTogglePane={togglePane}
                        onNewChart={t => void runPrompt(comparePrompt(t))}
                        onHover={(tile, mode) => setStatHover(tile ? { tile, mode } : null)} />
                )}

                {!spec || thinking ? <div aria-hidden style={{ height: 32, flex: 'none' }} /> : (
                    <div inert={locked} style={{ animation: 'pl-lnd-in var(--dur-xfade) var(--ease-enter) both', ...lockStyle }}>
                        <SpecChips spec={spec} data={shown?.data} edit={edit} open={open} setOpen={setOpen} maxNote={maxNote} onMaxNote={setMaxNote} stats={{ on: statsOn, onToggle: () => setStatsOn(v => !v) }} connectedWallet={connectedWallet} />
                    </div>
                )}
                {warnings.length > 0 && (
                    <div className="bld-warnings">
                        {warnings.map(w => <span key={w} className="ui-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-tertiary)' }}><Info size={12} />{w}</span>)}
                    </div>
                )}
                </div>
            </main>
            {shareOpen && spec && (
                <ShareSheet shared={shared} title={spec.title} prices={prices} busy={sharing} error={shareError}
                    thesis={spec.aside ?? ''} onThesisChange={v => edit(s => setAside(s, v))} onCreate={remember => void create(remember)}
                    userId={me?.id ?? (auth.status === 'in' ? auth.label : 'anon')} onClose={() => setShareOpen(false)} />
            )}
        </div>
    );
}
