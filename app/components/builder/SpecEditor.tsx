"use client";

import { useEffect, useState } from 'react';
import type { AnchorKind, ChartSpec, SeriesSpec, TokenResult, Variant } from '@plotline/types';
import { accOf, paletteOf, seriesColors } from '@/lib/charts/model';
import { ApiFailure, isAbort, searchTokens } from '@/lib/client-api';

export type Edit = (fn: (s: ChartSpec) => ChartSpec) => void;

// Limits mirrored from the Rust validation; the server's invalid_spec message stays the fallback
const MAX_SERIES = 3;
const MAX_ANNOTATIONS = 20;
const MAX_TEXT = 120;
const MAX_RANGE_MS = 730 * 864e5;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; // Solana address
const ACCENTS = ['#4ADE80', '#F59E0B', '#2DD4BF', '#60A5FA', '#A78BFA', '#F472B6'];
const PRESETS: [string, number][] = [['1M', 30], ['3M', 90], ['6M', 182], ['1Y', 365]];

const FIELD = 'h-9 w-full rounded-lg border border-line bg-field px-3 text-sm outline-none focus:border-ink disabled:opacity-40';
const LABEL = 'font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted';
const GHOST = 'rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:text-ink';

/** A search result as a spec series: onchain tokens by mint, CEX coins by CoinGecko id. */
export function seriesFrom(t: TokenResult): SeriesSpec | undefined {
    if (t.kind === 'onchain' && t.address) return { kind: 'onchain', network: t.network ?? 'solana', address: t.address, label: t.label };
    if (t.kind === 'coin' && t.coingecko_id) return { kind: 'coin', id: t.coingecko_id, label: t.label };
    return undefined;
}
const sameSeries = (a: SeriesSpec, b: SeriesSpec) => a.kind === b.kind && (a.kind === 'onchain' ? a.address === (b as typeof a).address : a.id === (b as typeof a).id);

// Dates: the spec stores ISO-8601 UTC; <input type="date"|"datetime-local"> hold the first 10 / 16 characters
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + ':00Z';
const midpoint = (r: ChartSpec['range']) => { const a = Date.parse(r.from), b = r.to ? Date.parse(r.to) : Date.now(); return iso((a + b) / 2); };
const daysAgo = (n: number) => iso(Date.now() - n * 864e5).slice(0, 10) + 'T00:00:00Z';
// Keep a range within the 730-day cap by moving the end that was not just edited
const fitRange = (r: ChartSpec['range'], edited: 'from' | 'to'): ChartSpec['range'] => {
    const from = Date.parse(r.from), to = r.to ? Date.parse(r.to) : Date.now();
    if (to - from <= MAX_RANGE_MS) return r;
    if (edited === 'from' && r.to) return { from: r.from, to: iso(from + MAX_RANGE_MS) };
    return { from: iso(to - MAX_RANGE_MS).slice(0, 10) + 'T00:00:00Z', to: r.to }; // live ranges always move `from`
};
const without = <K extends keyof ChartSpec>(s: ChartSpec, k: K): ChartSpec => { const c = { ...s }; delete c[k]; return c; };

function Section({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-2.5 border-b border-line p-5 last:border-b-0">
            <div className={LABEL}>{label}</div>
            {children}
        </div>
    );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
    return (
        <div role="radiogroup" className="flex rounded-lg border border-line p-0.5">
            {options.map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
                    className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${v === value ? 'bg-ink text-paper' : 'text-muted hover:text-ink'}`}>
                    {l}
                </button>
            ))}
        </div>
    );
}

function TokenSearch({ onPick, onCancel }: { onPick: (s: SeriesSpec) => void; onCancel: () => void }) {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<TokenResult[] | null>(null);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        const term = q.trim();
        if (term.length < 2) { setResults(null); return; }
        const ac = new AbortController();
        const t = setTimeout(() => {
            searchTokens(term, ac.signal).then(r => { setResults(r); setErr(null); })
                .catch(e => { if (!isAbort(e)) setErr(e instanceof ApiFailure ? e.message : 'Search failed'); });
        }, 250);
        return () => { clearTimeout(t); ac.abort(); };
    }, [q]);

    return (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-field p-2">
            <div className="flex gap-2">
                <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Escape' && onCancel()}
                    placeholder="Name, ticker or mint address" className="h-8 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none" />
                <button type="button" onClick={onCancel} className={GHOST}>Cancel</button>
            </div>
            {err && <div className="px-2 text-xs text-bad">{err}</div>}
            {results?.length === 0 && <div className="px-2 pb-1 text-xs text-muted">No matches.</div>}
            <ul className="flex max-h-56 flex-col overflow-auto">
                {results?.map((r, i) => {
                    const s = seriesFrom(r);
                    return s && (
                        <li key={i}>
                            <button type="button" onClick={() => onPick(s)} className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-panel">
                                <span className="font-medium">{r.label}</span>
                                <span className="min-w-0 flex-1 truncate text-muted">{r.name}</span>
                                <span className="font-mono text-[10.5px] text-muted">{r.kind === 'onchain' ? 'Solana' : 'CEX'}{r.rank ? ` #${r.rank}` : ''}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

/** Every field of the ChartSpec as an editable control. Each change goes through `edit`, which re-previews. */
export default function SpecEditor({ spec, edit }: { spec: ChartSpec; edit: Edit }) {
    const [picker, setPicker] = useState<number | 'new' | null>(null);
    const [addr, setAddr] = useState(spec.wallet?.address ?? '');
    useEffect(() => setAddr(spec.wallet?.address ?? ''), [spec.wallet?.address]);
    const onchain = spec.series.flatMap(x => (x.kind === 'onchain' ? [x] : []));
    const walletToken = spec.wallet?.token ?? onchain[0]?.address;
    const addrOk = BASE58.test(addr.trim());
    // Empty removes the overlay; a valid address applies it; anything in between stays local until it is valid
    const setWallet = (value: string, token: string | undefined) => {
        const a = value.trim();
        if (!a) edit(s => without(s, 'wallet'));
        else if (BASE58.test(a) && token) edit(s => ({ ...s, wallet: { address: a, token } }));
    };
    const dark = spec.theme.mode === 'dark', th = paletteOf(dark);
    const cols = seriesColors(th, accOf(spec.theme.accent, th.bg, dark).line);

    // The wallet overlay needs its token among the onchain series, so drop it when that series goes away
    const setSeries = (series: SeriesSpec[]) => edit(s => {
        const next = { ...s, series };
        return s.wallet && !series.some(x => x.kind === 'onchain' && x.address === s.wallet?.token) ? without(next, 'wallet') : next;
    });
    const pick = (s: SeriesSpec) => {
        const at = picker;
        setPicker(null);
        if (spec.series.some(x => sameSeries(x, s))) return;
        setSeries(at === 'new' || at === null ? [...spec.series, s] : spec.series.map((x, i) => (i === at ? s : x)));
    };
    const patchAnnotation = (i: number, p: Partial<ChartSpec['annotations'][number]>) =>
        edit(s => ({ ...s, annotations: s.annotations.map((a, j) => (j === i ? { ...a, ...p } : a)) }));

    return (
        <aside className="rounded-2xl border border-line bg-panel" aria-label="Chart spec">
            <Section label="Style">
                <Seg<Variant> value={spec.variant} onChange={variant => edit(s => ({ ...s, variant }))}
                    options={[['heat', 'Heat line'], ['hairline', 'Hairline'], ['report', 'Report']]} />
                <input aria-label="Title" maxLength={MAX_TEXT} value={spec.title} onChange={e => edit(s => ({ ...s, title: e.target.value }))} className={FIELD} placeholder="Title" />
            </Section>

            <Section label={`Series ${spec.series.length}/${MAX_SERIES}`}>
                <div className="flex flex-wrap gap-2">
                    {spec.series.map((s, i) => (
                        <span key={i} className="inline-flex items-center rounded-full border border-line bg-field text-sm">
                            <button type="button" title="Swap token" onClick={() => setPicker(i)} className="flex items-center gap-2 py-1.5 pl-3 pr-2">
                                <span className="size-2 rounded-full" style={{ background: cols[i] }} />{s.label}
                            </button>
                            {spec.series.length > 1 && (
                                <button type="button" aria-label={`Remove ${s.label}`} onClick={() => setSeries(spec.series.filter((_, j) => j !== i))} className="py-1.5 pl-1 pr-3 text-muted hover:text-ink">×</button>
                            )}
                        </span>
                    ))}
                    {spec.series.length < MAX_SERIES && (
                        <button type="button" onClick={() => setPicker('new')} className="rounded-full border border-dashed border-line px-3 py-1.5 text-sm text-muted hover:text-ink">+ Add token</button>
                    )}
                </div>
                {picker !== null && <TokenSearch onPick={pick} onCancel={() => setPicker(null)} />}
            </Section>

            <Section label="Wallet trades">
                <input aria-label="Wallet address" value={addr} disabled={onchain.length === 0} spellCheck={false} placeholder="Solana wallet address"
                    onChange={e => { setAddr(e.target.value); setWallet(e.target.value, walletToken); }} className={`${FIELD} font-mono text-xs`} />
                {onchain.length === 0
                    ? <p className="text-xs text-muted">Needs a Solana token series. CEX coins have no wallet trades.</p>
                    : (
                        <label className="flex items-center gap-2 text-xs text-muted">Token
                            <select value={walletToken} onChange={e => setWallet(addr, e.target.value)} className="h-8 flex-1 rounded-lg border border-line bg-field px-2 text-sm text-ink outline-none focus:border-ink">
                                {onchain.map(x => <option key={x.address} value={x.address}>{x.label}</option>)}
                            </select>
                        </label>
                    )}
                {addr.trim() && !addrOk && <p className="text-xs text-bad">A Solana address is 32 to 44 base58 characters. Not applied yet.</p>}
                {spec.wallet && <p className="text-xs text-muted">Buys and sells are drawn on the line, with the average buy price.</p>}
            </Section>

            <Section label="Range, 2 years max">
                <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1 text-xs text-muted">From
                        <input type="date" className={FIELD} value={spec.range.from.slice(0, 10)}
                            onChange={e => e.target.value && edit(s => ({ ...s, range: fitRange({ ...s.range, from: `${e.target.value}T00:00:00Z` }, 'from') }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted">To
                        <input type="date" className={FIELD} disabled={spec.range.to === null} value={spec.range.to?.slice(0, 10) ?? ''}
                            onChange={e => e.target.value && edit(s => ({ ...s, range: fitRange({ ...s.range, to: `${e.target.value}T00:00:00Z` }, 'to') }))} />
                    </label>
                </div>
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={spec.range.to === null}
                        onChange={e => edit(s => ({ ...s, range: fitRange({ ...s.range, to: e.target.checked ? null : daysAgo(0) }, 'to') }))} />
                    Live, up to now
                </label>
                <div className="flex gap-1.5">
                    {PRESETS.map(([l, d]) => <button key={l} type="button" className={GHOST} onClick={() => edit(s => ({ ...s, range: { from: daysAgo(d), to: null } }))}>{l}</button>)}
                </div>
            </Section>

            <Section label="Anchor">
                <Seg<AnchorKind | 'none'> value={spec.anchor?.kind ?? 'none'} options={[['none', 'None'], ['called', 'Called'], ['published', 'Published']]}
                    onChange={v => edit(s => (v === 'none' ? without(s, 'anchor') : { ...s, anchor: { kind: v, at: s.anchor?.at ?? midpoint(s.range) } }))} />
                {spec.anchor && (
                    <input type="datetime-local" aria-label="Anchor time (UTC)" className={FIELD} value={spec.anchor.at.slice(0, 16)}
                        onChange={e => e.target.value && edit(s => (s.anchor ? { ...s, anchor: { ...s.anchor, at: `${e.target.value}:00Z` } } : s))} />
                )}
                <p className="text-xs text-muted">Times are UTC. &ldquo;Call it&rdquo; ignores this and stamps the price right now.</p>
            </Section>

            <Section label={`Annotations ${spec.annotations.length}/${MAX_ANNOTATIONS}`}>
                {spec.annotations.map((a, i) => (
                    <div key={i} className="flex flex-col gap-1.5 rounded-xl border border-line bg-field p-2">
                        <div className="flex gap-1.5">
                            <input aria-label="Annotation label" maxLength={MAX_TEXT} placeholder="Label, e.g. Coinbase listing" value={a.label}
                                onChange={e => patchAnnotation(i, { label: e.target.value })} className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-sm outline-none" />
                            <button type="button" aria-label="Remove annotation" className="px-2 text-muted hover:text-ink"
                                onClick={() => edit(s => ({ ...s, annotations: s.annotations.filter((_, j) => j !== i) }))}>×</button>
                        </div>
                        <input type="datetime-local" aria-label="Annotation time (UTC)" value={a.at.slice(0, 16)} className="h-8 rounded-md border border-line bg-panel px-2 text-xs outline-none focus:border-ink"
                            onChange={e => e.target.value && patchAnnotation(i, { at: `${e.target.value}:00Z` })} />
                    </div>
                ))}
                <button type="button" disabled={spec.annotations.length >= MAX_ANNOTATIONS} className="self-start rounded-full border border-dashed border-line px-3 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-40"
                    onClick={() => edit(s => ({ ...s, annotations: [...s.annotations, { at: midpoint(s.range), label: '' }] }))}>+ Add annotation</button>
            </Section>

            <Section label="Theme">
                <Seg value={spec.theme.mode} options={[['dark', 'Dark'], ['light', 'Light']]} onChange={mode => edit(s => ({ ...s, theme: { ...s.theme, mode } }))} />
                <div className="flex items-center gap-2">
                    {ACCENTS.map(c => (
                        <button key={c} type="button" aria-label={`Accent ${c}`} onClick={() => edit(s => ({ ...s, theme: { ...s.theme, accent: c } }))}
                            className={`size-6 rounded-full border-2 ${spec.theme.accent.toUpperCase() === c ? 'border-ink' : 'border-transparent'}`} style={{ background: c }} />
                    ))}
                    <input type="color" aria-label="Custom accent" value={spec.theme.accent.toLowerCase()} className="ml-auto size-7 cursor-pointer rounded-md border border-line bg-transparent p-0.5"
                        onChange={e => edit(s => ({ ...s, theme: { ...s.theme, accent: e.target.value } }))} />
                </div>
            </Section>
        </aside>
    );
}
