"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { Calendar, Check, MapPin, MessageSquare, Palette, Plus, Wallet, X } from 'lucide-react';
import type { AnchorKind, ChartData, ChartSpec, LineStyle, SeriesSpec, SeriesTheme, TokenResult } from '@plotline/types';
import { Button, Chip, TextField, TokenLogo } from '@/components/ui/core';
import { AccentPicker, DateRangePicker, SegmentedControl, type RangePreset } from '@/components/ui/forms';
import DirectionChart from '@/components/charts/DirectionChart';
import { EMBED } from '@/lib/charts/directions';
import { STYLES } from '@/lib/charts/styles';
import { Popover, TokenSearch, useDismiss, type TokenOption } from '@/components/ui/overlays';
import { fmtDay } from '@/lib/charts/model';
import { resolveSeriesStyles } from '@/lib/charts/plotline';
import { ApiFailure, isAbort, searchTokens } from '@/lib/client-api';
import {
    BASE58, MAX_ANNOTATIONS, MAX_SERIES, MAX_TEXT, daysAgo, fitRange, midpoint, rangeLabel, sameSeries, describeToken, seriesFrom, seriesKey, without,
} from '@/lib/spec-edit';

export type Edit = (fn: (s: ChartSpec) => ChartSpec) => void;
export type OpenKey = 'style' | 'range' | 'anchor' | 'notes' | 'wallet' | 'theme' | 'add' | `swap:${number}` | null;

const VARIANTS = (Object.keys(STYLES) as ChartSpec['variant'][]).map(id => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const PRESET_DAYS: Record<Exclude<RangePreset, 'Live'>, number> = { '7D': 7, '30D': 30, '90D': 90, '1Y': 365, '2Y': 730 };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Token rows from the API. Typed text goes to GET /v1/tokens/search (debounced, cancelled when superseded). */
function TokenMenu({ selected, onPick }: { selected: SeriesSpec[]; onPick: (s: SeriesSpec) => void }) {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<TokenResult[] | null>(null);
    const [status, setStatus] = useState<string | undefined>();
    useEffect(() => {
        const term = q.trim();
        if (term.length < 2) { setResults(null); setStatus(undefined); return; }
        const ac = new AbortController();
        setStatus('Searching');
        const t = setTimeout(() => {
            searchTokens(term, ac.signal).then(r => { setResults(r); setStatus(r.length ? undefined : `No token matches "${term}". Try the mint address.`); })
                .catch(e => { if (!isAbort(e)) setStatus(e instanceof ApiFailure ? e.message : 'Search failed'); });
        }, 250);
        return () => { clearTimeout(t); ac.abort(); };
    }, [q]);
    const tokens: (TokenOption & { s: SeriesSpec })[] = (results ?? []).flatMap(r => {
        const s = seriesFrom(r);
        return s ? [{ key: seriesKey(s), symbol: r.label, name: r.name, mint: r.address, badge: describeToken(r) || undefined, s }] : [];
    });
    return <TokenSearch query={q} onQuery={setQ} tokens={tokens} selected={selected.map(seriesKey)} max={MAX_SERIES} status={status} onSelect={t => onPick((t as (typeof tokens)[number]).s)} />;
}

function WalletMenu({ spec, edit }: { spec: ChartSpec; edit: Edit }) {
    const [addr, setAddr] = useState(spec.wallet?.address ?? '');
    useEffect(() => setAddr(spec.wallet?.address ?? ''), [spec.wallet?.address]);
    const onchain = spec.series.flatMap(x => (x.kind === 'onchain' ? [x] : []));
    const token = spec.wallet?.token ?? onchain[0]?.address;
    const ok = BASE58.test(addr.trim());
    // Empty removes the overlay; a valid address applies it; anything in between stays local until it is valid
    const commit = (value: string, tok: string | undefined) => {
        const a = value.trim();
        if (!a) edit(s => without(s, 'wallet'));
        else if (BASE58.test(a) && tok) edit(s => ({ ...s, wallet: { address: a, token: tok } }));
    };
    return (
        <Popover width={340} title="Wallet trades" padding={16} label="Wallet trades">
            {onchain.length === 0
                ? <p style={{ margin: 0, font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>Needs a Solana token. CEX coins have no wallet trades.</p>
                : (
                    <>
                        <TextField mono size="sm" icon={Wallet} placeholder="Solana wallet address" spellCheck={false} value={addr} aria-label="Wallet address"
                            error={addr.trim() && !ok ? 'A Solana address is 32 to 44 characters. Not applied yet.' : undefined}
                            onChange={e => { setAddr(e.target.value); commit(e.target.value, token); }} />
                        <label className="ui-field">
                            <span className="ui-field-label">Token</span>
                            <SegmentedControl fullWidth value={token ?? ''} onChange={v => commit(addr, v)} options={onchain.map(x => ({ value: x.address, label: x.label }))} />
                        </label>
                        <span style={{ font: '400 12px/16px var(--font-sans)', color: 'var(--text-tertiary)' }}>Buys and sells are drawn on the line, with the average buy price.</span>
                    </>
                )}
        </Popover>
    );
}

/** The spec as a row of chips. Each opens its popover; every change goes through `edit` (which re-previews). */
export default function SpecChips({ spec, edit, open, setOpen, preview, maxNote, onMaxNote }: {
    spec: ChartSpec;
    edit: Edit;
    open: OpenKey;
    setOpen: (k: OpenKey) => void;
    /** The chart as it is now, drawn in every style in the picker (absent while it loads). */
    preview?: { spec: ChartSpec; data: ChartData };
    /** Show the "Max 3 tokens. Swap one" pill (from the prompt, or from trying to add a fourth). */
    maxNote: boolean;
    onMaxNote: (v: boolean) => void;
}) {
    const ref = useDismiss<HTMLDivElement>(open !== null, () => setOpen(null));
    const toggle = (k: Exclude<OpenKey, null>) => setOpen(open === k ? null : k);
    const pop = (k: OpenKey, node: ReactNode, align: 'left' | 'right' = 'left') => open === k && (
        <div style={{ position: 'absolute', bottom: 40, [align]: 0, zIndex: 20 }}>{node}</div>
    );
    const wrap = (chip: ReactNode, k: OpenKey, node: ReactNode, align?: 'left' | 'right') => <div key={k} style={{ position: 'relative' }}>{chip}{pop(k, node, align)}</div>;

    const setSeries = (series: SeriesSpec[]) => edit(s => {
        const next: ChartSpec = {
            ...s,
            series,
            theme: s.theme.series ? { ...s.theme, series: s.theme.series.slice(0, series.length) } : s.theme,
        };
        // The wallet overlay needs its token among the onchain series
        return s.wallet && !series.some(x => x.kind === 'onchain' && x.address === s.wallet?.token) ? without(next, 'wallet') : next;
    });
    const pick = (s: SeriesSpec) => {
        const at = open;
        setOpen(null);
        if (spec.series.some(x => sameSeries(x, s))) return;
        const swap = typeof at === 'string' && at.startsWith('swap:') ? Number(at.slice(5)) : -1;
        setSeries(swap >= 0 ? spec.series.map((x, i) => (i === swap ? s : x)) : [...spec.series, s]);
        onMaxNote(false);
    };

    const preset = ((): RangePreset | undefined => {
        if (spec.range.to) return undefined;
        const days = Math.round((Date.now() - Date.parse(spec.range.from)) / 864e5);
        return (Object.keys(PRESET_DAYS) as (keyof typeof PRESET_DAYS)[]).find(k => Math.abs(PRESET_DAYS[k] - days) <= 1);
    })();
    const v = VARIANTS.find(x => x.id === spec.variant) ?? VARIANTS[0];
    const dark = spec.theme.mode === 'dark';
    const styles = resolveSeriesStyles(spec.theme, spec.series.length);
    const editSeriesTheme = (i: number, patch: Partial<SeriesTheme>) => edit(s => {
        const nextSeries = Array.from({ length: s.series.length }, (_, j) => ({ ...(s.theme.series?.[j] ?? {}) }));
        nextSeries[i] = { ...nextSeries[i], ...patch };
        return {
            ...s,
            theme: {
                ...s.theme,
                accent: i === 0 && patch.color ? patch.color : s.theme.accent,
                series: nextSeries,
            },
        };
    });
    const anchor = spec.anchor;
    const anchorWord = (k: AnchorKind) => (k === 'called' ? 'Shared' : 'Published');
    const patchNote = (i: number, p: Partial<ChartSpec['annotations'][number]>) => edit(s => ({ ...s, annotations: s.annotations.map((a, j) => (j === i ? { ...a, ...p } : a)) }));

    return (
        <div ref={ref} style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'flex-start', flexWrap: 'wrap' }}>
            {wrap(<Chip icon={Palette} label={v.name} caret active={open === 'style'} onClick={() => toggle('style')} />, 'style', (
                <Popover width={600} title="Style" onClose={() => setOpen(null)} padding={16}>
                    <span style={{ font: '400 12px/16px var(--font-mono)', color: 'var(--text-tertiary)', marginTop: -8 }}>Sets the look of the shared image card.</span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, maxHeight: 440, overflowY: 'auto', padding: 4, margin: -4 }}>
                        {VARIANTS.map(x => {
                            const cur = x.id === spec.variant;
                            return (
                                <button key={x.id} type="button" onClick={() => { edit(s => ({ ...s, variant: x.id })); setOpen(null); }}
                                    style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 8, borderRadius: 16, cursor: 'pointer', background: 'transparent', color: 'inherit', textAlign: 'left', border: `1px solid ${cur ? 'var(--accent-secondary)' : 'var(--border-hairline)'}`, boxShadow: cur ? '0 0 0 4px var(--focus-halo)' : 'none' }}>
                                    <div style={{ aspectRatio: `${EMBED.W} / ${EMBED.H}`, borderRadius: 10, background: 'var(--surface-1)', overflow: 'hidden' }}>
                                        {preview && <DirectionChart spec={{ ...preview.spec, variant: x.id }} data={preview.data} size={{ ...EMBED, id: `pick-${x.id}` }} />}
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px', height: 20 }}>
                                        <span style={{ font: '500 13px/16px var(--font-sans)' }}>{x.name}</span>
                                        {cur && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, font: '500 12px/16px var(--font-sans)', color: 'var(--accent-ink)' }}><Check size={14} />Current</span>}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </Popover>
            ))}

            {spec.series.map((s, i) => wrap(
                <Chip logo={<TokenLogo symbol={s.label} size={24} />} label={s.label} active={open === `swap:${i}`} onClick={() => toggle(`swap:${i}`)}
                    onRemove={spec.series.length > 1 ? () => setSeries(spec.series.filter((_, j) => j !== i)) : undefined} />,
                `swap:${i}`, <TokenMenu selected={spec.series} onPick={pick} />,
            ))}
            {spec.series.length < MAX_SERIES
                ? wrap(<Chip icon={Plus} label="" active={open === 'add'} onClick={() => toggle('add')} title="Add a token" />, 'add', <TokenMenu selected={spec.series} onPick={pick} />)
                : <Chip icon={Plus} label="" onClick={() => onMaxNote(true)} title="Max 3 tokens" />}
            {maxNote && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, height: 32, padding: '0 4px 0 12px', borderRadius: 9999, background: 'var(--surface-1)', border: '1px solid var(--border-hairline)', font: '400 13px/16px var(--font-sans)', whiteSpace: 'nowrap' }}>
                    Max 3 tokens.<Button variant="ghost" size="sm" style={{ height: 26, padding: '0 10px', fontSize: 13 }} onClick={() => { onMaxNote(false); setOpen(`swap:${MAX_SERIES - 1}`); }}>Swap one</Button>
                </span>
            )}

            {wrap(<Chip icon={Calendar} label={rangeLabel(spec.range, fmtDay)} caret active={open === 'range'} onClick={() => toggle('range')} />, 'range', (
                <Popover width={340} title="Range" onClose={() => setOpen(null)} padding={16}>
                    <DateRangePicker preset={preset} from={spec.range.from.slice(0, 10)} to={spec.range.to?.slice(0, 10) ?? null}
                        onPreset={p => edit(s => ({ ...s, range: fitRange(p === 'Live' ? { ...s.range, to: null } : { from: daysAgo(PRESET_DAYS[p]), to: null }, 'to') }))}
                        onRange={(f, t) => edit(s => ({ ...s, range: fitRange({ from: `${f}T00:00:00Z`, to: `${t}T00:00:00Z` }, 'to') }))} />
                    <span style={{ font: '400 12px/16px var(--font-sans)', color: 'var(--text-tertiary)' }}>Up to 2 years.</span>
                </Popover>
            ))}

            {wrap(<Chip icon={MapPin} label={anchor ? `${anchorWord(anchor.kind)} · ${fmtDay(Date.parse(anchor.at) / 1000)}` : '+'} caret={!!anchor} active={open === 'anchor'} onClick={() => toggle('anchor')} />, 'anchor', (
                <Popover width={320} title="Anchor" onClose={() => setOpen(null)} padding={16}>
                    <SegmentedControl<AnchorKind | 'none'> fullWidth value={anchor?.kind ?? 'none'} options={[{ value: 'none', label: 'None' }, { value: 'called', label: 'Shared' }, { value: 'published', label: 'Published' }]}
                        onChange={k => edit(s => (k === 'none' ? without(s, 'anchor') : { ...s, anchor: { kind: k, at: s.anchor?.at ?? midpoint(s.range) } }))} />
                    {anchor && <TextField size="sm" type="datetime-local" aria-label="Anchor time (UTC)" mono value={anchor.at.slice(0, 16)} onChange={e => e.target.value && edit(s => (s.anchor ? { ...s, anchor: { ...s.anchor, at: `${e.target.value}:00Z` } } : s))} />}
                    <span style={{ font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>
                        {anchor?.kind === 'published' ? 'Marks the day your article went live. Times are UTC.' : 'Measures the move from this moment. Times are UTC.'}
                    </span>
                </Popover>
            ))}

            {wrap(<Chip icon={MessageSquare} label={spec.annotations.length ? String(spec.annotations.length) : '+'} caret={spec.annotations.length > 0} active={open === 'notes'} onClick={() => toggle('notes')} />, 'notes', (
                <Popover width={340} title={`Annotations ${spec.annotations.length}/${MAX_ANNOTATIONS}`} onClose={() => setOpen(null)} padding={16}>
                    {spec.annotations.map((a, i) => (
                        <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 16, background: 'var(--surface-2)' }}>
                            <div style={{ display: 'flex', gap: 6 }}>
                                <TextField size="sm" autoFocus={!a.label} aria-label="Annotation label" placeholder="Add a note" maxLength={MAX_TEXT} value={a.label} onChange={e => patchNote(i, { label: e.target.value })} style={{ flex: 1 }} />
                                <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Remove annotation" onClick={() => edit(s => ({ ...s, annotations: s.annotations.filter((_, j) => j !== i) }))} />
                            </div>
                            <TextField size="sm" mono type="datetime-local" aria-label="Annotation time (UTC)" value={a.at.slice(0, 16)} onChange={e => e.target.value && patchNote(i, { at: `${e.target.value}:00Z` })} />
                        </div>
                    ))}
                    <Button variant="secondary" size="sm" icon={Plus} disabled={spec.annotations.length >= MAX_ANNOTATIONS} onClick={() => edit(s => ({ ...s, annotations: [...s.annotations, { at: midpoint(s.range), label: '' }] }))}>Add annotation</Button>
                </Popover>
            ), 'right')}

            {wrap(<Chip icon={Wallet} label={spec.wallet ? short(spec.wallet.address) : '+'} active={!!spec.wallet || open === 'wallet'} onClick={() => toggle('wallet')} onRemove={spec.wallet ? () => edit(s => without(s, 'wallet')) : undefined} />, 'wallet', <WalletMenu spec={spec} edit={edit} />, 'right')}

            {wrap(<Chip dot={styles[0]?.color ?? spec.theme.accent} label={dark ? 'Dark' : 'Light'} caret active={open === 'theme'} onClick={() => toggle('theme')} />, 'theme', (
                <Popover width={320} title="Theme" onClose={() => setOpen(null)} padding={16}>
                    <SegmentedControl fullWidth value={spec.theme.mode} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} onChange={mode => edit(s => ({ ...s, theme: { ...s.theme, mode } }))} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: 'min(480px, 65vh)', overflowY: 'auto', paddingRight: 2 }}>
                        {spec.series.map((s, i) => {
                            const st = styles[i];
                            return (
                                <div key={seriesKey(s)} style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: i ? 10 : 2, borderTop: i ? '1px solid var(--border-hairline)' : undefined }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, font: '500 13px/18px var(--font-sans)' }}>
                                            <svg width="20" height="8" aria-hidden><line x1="1" x2="19" y1="4" y2="4" stroke={st.color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={st.line === 'dotted' ? '1.5 5' : undefined} /></svg>
                                            {s.label}
                                        </span>
                                        <div role="radiogroup" aria-label={`${s.label} line style`} className="ui-seg" style={{ padding: 2 }}>
                                            {(['solid', 'dotted'] as LineStyle[]).map(line => (
                                                <button key={line} type="button" role="radio" aria-checked={st.line === line} onClick={() => editSeriesTheme(i, { line })}
                                                    style={{ height: 24, padding: '0 10px', fontSize: 12, lineHeight: '16px' }}>
                                                    {line === 'solid' ? 'Solid' : 'Dotted'}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <AccentPicker compact value={st.color} onChange={color => editSeriesTheme(i, { color })} />
                                </div>
                            );
                        })}
                    </div>
                    <span style={{ font: '400 12px/16px var(--font-sans)', color: 'var(--text-tertiary)' }}>Colours and line styles apply to the shared card too.</span>
                </Popover>
            ), 'right')}
        </div>
    );
}
