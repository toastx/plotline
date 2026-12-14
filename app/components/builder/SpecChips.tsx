"use client";

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlignLeft, Calendar, ChartColumn, MapPin, MessageSquare, Palette, Plus, Wallet } from 'lucide-react';
import type { AnchorKind, Aspect, ChartData, ChartSpec, LineStyle, SeriesSpec, SeriesTheme, ThemeMode, TokenResult, Variant } from '@plotline/types';
import { Button, Chip, TextField, TokenLogo } from '@/components/ui/core';
import { AccentPicker, DateRangePicker, SegmentedControl, Toggle } from '@/components/ui/forms';
import { Popover, TokenSearch, useDismiss, type TokenOption } from '@/components/ui/overlays';
import { ASPECTS } from '@/lib/charts/layout';
import { fmtDay } from '@/lib/charts/model';
import { resolveSeriesStyles } from '@/lib/charts/plotline';
import { renderPlotlineSvg, themeColors } from '@/lib/charts/plotline-svg';
import { useConnectWallet } from '@/lib/auth';
import { ApiFailure, isAbort, searchTokens } from '@/lib/client-api';
import {
    BASE58, MAX_SERIES, PRESET_DAYS, THEME_NAMES, VARIANT_NAMES, daysAgo, fitRange, midpoint, presetOf, rangeLabel, sameSeries, describeToken, seriesFrom, seriesKey, setCandles, without,
} from '@/lib/spec-edit';

export type Edit = (fn: (s: ChartSpec) => ChartSpec) => void;
/** `notes` and `rangeTop` open outside the chip row (the annotations drawer, the range control on the chart card). */
export type OpenKey = 'style' | 'range' | 'rangeTop' | 'anchor' | 'notes' | 'wallet' | 'theme' | 'add' | `swap:${number}` | null;

const VARIANTS = Object.keys(VARIANT_NAMES) as Variant[];
const THEME_OPTIONS = (Object.keys(THEME_NAMES) as ThemeMode[]).map(value => ({ value, label: THEME_NAMES[value] }));
/** The theme as a swatch: its background and its ink side by side. */
const themeDot = (mode: ThemeMode) => `linear-gradient(135deg, ${themeColors(mode).bg} 50%, ${themeColors(mode).text} 50%)`;
/** Popover width that never outgrows a phone: `n` px, or the viewport less 16px a side. */
const popW = (n: number) => `min(${n}px, calc(100vw - 32px))`;
// Proportion glyphs for the aspect control, in px
const GLYPH: Record<Aspect, [number, number]> = { '16:9': [16, 9], '4:3': [16, 12], '1:1': [12, 12] };
const ASPECT_OPTIONS = ASPECTS.map(value => ({ value, label: <span className="bld-aspect"><i style={{ width: GLYPH[value][0], height: GLYPH[value][1] }} />{value}</span> }));
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** The id of the note input the chart draws under its title. */
const NOTE_INPUT = 'pl-note-input';

/** Whether the element with this id has focus (the canvas owns the input, so the chip row listens at the document). */
function useFocusWithin(id: string) {
    const [on, setOn] = useState(false);
    useEffect(() => {
        const track = (e: FocusEvent) => setOn(e.type === 'focusin' && (e.target as Element | null)?.id === id);
        document.addEventListener('focusin', track);
        document.addEventListener('focusout', track);
        return () => { document.removeEventListener('focusin', track); document.removeEventListener('focusout', track); };
    }, [id]);
    return on;
}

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

/** The style popover: each style as a small preview of the user's own chart (the SVG renderer, scaled down by its viewBox), then the aspect. */
function StyleMenu({ spec, data, edit, onClose }: { spec: ChartSpec; data?: ChartData; edit: Edit; onClose: () => void }) {
    // Rendered once per spec or data change, so typing elsewhere in the builder does not redraw six charts
    const thumbs = useMemo(() => (data ? VARIANTS.map(variant => renderPlotlineSvg({ ...spec, variant }, data, { W: 960, k: 1, id: `thumb-${variant}` })) : []), [spec, data]);
    return (
        <Popover width={popW(600)} title="Style" onClose={onClose} padding={16} style={{ maxHeight: 'calc(100dvh - 120px)', overflowY: 'auto' }}>
            <div role="radiogroup" aria-label="Style" className="bld-styles">
                {VARIANTS.map((variant, i) => (
                    <button key={variant} type="button" role="radio" aria-checked={variant === spec.variant} className="bld-style" onClick={() => edit(s => ({ ...s, variant }))}>
                        {thumbs[i] && <span className="bld-thumb" aria-hidden>{thumbs[i]}</span>}
                        {VARIANT_NAMES[variant]}
                    </button>
                ))}
            </div>
            <SegmentedControl fullWidth value={spec.aspect} options={ASPECT_OPTIONS} onChange={aspect => edit(s => ({ ...s, aspect }))} />
        </Popover>
    );
}

function WalletMenu({ spec, edit }: { spec: ChartSpec; edit: Edit }) {
    const [addr, setAddr] = useState(spec.wallet?.address ?? '');
    useEffect(() => setAddr(spec.wallet?.address ?? ''), [spec.wallet?.address]);
    const onchain = spec.series.flatMap(x => (x.kind === 'onchain' ? [x] : []));
    const token = spec.wallet?.token ?? onchain[0]?.address;
    const [walletError, setWalletError] = useState<string>();
    const connectWallet = useConnectWallet();
    const ok = BASE58.test(addr.trim());
    // Empty removes the overlay; a valid address applies it; anything in between stays local until it is valid
    const commit = (value: string, tok: string | undefined) => {
        const a = value.trim();
        if (!a) edit(s => without(s, 'wallet'));
        else if (BASE58.test(a) && tok) edit(s => ({ ...s, wallet: { address: a, token: tok } }));
    };
    return (
        <Popover width={popW(340)} title="Wallet trades" padding={16} label="Wallet trades">
            {onchain.length === 0
                ? <p style={{ margin: 0, font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>Needs a Solana token. CEX coins have no wallet trades.</p>
                : (
                    <>
                        <TextField mono size="sm" icon={Wallet} placeholder="Solana wallet address" spellCheck={false} value={addr} aria-label="Wallet address"
                            error={walletError ?? (addr.trim() && !ok ? 'A Solana address is 32 to 44 characters. Not applied yet.' : undefined)}
                            onChange={e => { setWalletError(undefined); setAddr(e.target.value); commit(e.target.value, token); }} />
                        <Button variant="secondary" size="sm" icon={Wallet} onClick={() => connectWallet().then(({ address: a }) => { setWalletError(undefined); setAddr(a); commit(a, token); }, e => setWalletError(e instanceof Error ? e.message : 'Could not connect the wallet.'))}>Use my wallet</Button>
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

/** Range popover: presets, Live, and custom dates. Shared by the range chip and the control on the chart card. */
export function RangeMenu({ spec, edit, onClose }: { spec: ChartSpec; edit: Edit; onClose: () => void }) {
    return (
        <Popover width={popW(340)} title="Range" onClose={onClose} padding={16}>
            <DateRangePicker preset={presetOf(spec.range)} from={spec.range.from.slice(0, 10)} to={spec.range.to?.slice(0, 10) ?? null}
                onPreset={p => edit(s => ({ ...s, range: fitRange(p === 'Live' ? { ...s.range, to: null } : { from: daysAgo(PRESET_DAYS[p]), to: null }, 'to') }))}
                onRange={(f, t) => edit(s => ({ ...s, range: fitRange({ from: `${f}T00:00:00Z`, to: `${t}T00:00:00Z` }, 'to') }))} />
            <span style={{ font: '400 12px/16px var(--font-sans)', color: 'var(--text-tertiary)' }}>Up to 2 years.</span>
        </Popover>
    );
}

/** The spec as a row of chips. Each opens its popover; every change goes through `edit` (which re-previews). */
export default function SpecChips({ spec, data, edit, open, setOpen, maxNote, onMaxNote, stats }: {
    spec: ChartSpec;
    /** The chart's data, for the style previews. */
    data?: ChartData;
    edit: Edit;
    open: OpenKey;
    setOpen: (k: OpenKey) => void;
    /** Show the "Max 3 tokens. Swap one" pill (from the prompt, or from trying to add a fourth). */
    maxNote: boolean;
    onMaxNote: (v: boolean) => void;
    /** The Stats chip, shown only when given: `on` while the stats strip is open. */
    stats?: { on: boolean; onToggle: () => void };
}) {
    const ref = useDismiss<HTMLDivElement>(open !== null && open !== 'notes' && open !== 'rangeTop', () => setOpen(null)); // the drawer and the chart card's range control live outside the chips and close themselves
    const noteFocused = useFocusWithin(NOTE_INPUT);
    const toggle = (k: Exclude<OpenKey, null>) => setOpen(open === k ? null : k);
    const pop = (k: OpenKey, node: ReactNode, align: 'left' | 'right' = 'left') => open === k && (
        <div className="bld-pop" data-align={align}>{node}</div>
    );
    const wrap = (chip: ReactNode, k: OpenKey, node: ReactNode, align?: 'left' | 'right', className?: string) => <div key={k} className={className ? `bld-chip ${className}` : 'bld-chip'}>{chip}{pop(k, node, align)}</div>;

    const setSeries = (series: SeriesSpec[]) => edit(s => {
        const next: ChartSpec = {
            ...s,
            series,
            theme: s.theme.series ? { ...s.theme, series: s.theme.series.slice(0, series.length) } : s.theme,
        };
        // The wallet overlay needs its token among the onchain series; candles draw one token only
        const kept = series.length > 1 ? setCandles(next, false) : next;
        return s.wallet && !series.some(x => x.kind === 'onchain' && x.address === s.wallet?.token) ? without(kept, 'wallet') : kept;
    });
    const pick = (s: SeriesSpec) => {
        const at = open;
        setOpen(null);
        if (spec.series.some(x => sameSeries(x, s))) return;
        const swap = typeof at === 'string' && at.startsWith('swap:') ? Number(at.slice(5)) : -1;
        setSeries(swap >= 0 ? spec.series.map((x, i) => (i === swap ? s : x)) : [...spec.series, s]);
        onMaxNote(false);
    };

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

    return (
        <div ref={ref} className="bld-chips">
            {wrap(<Chip icon={Palette} label={VARIANT_NAMES[spec.variant]} caret active={open === 'style'} onClick={() => toggle('style')} />, 'style', <StyleMenu spec={spec} data={data} edit={edit} onClose={() => setOpen(null)} />)}

            {spec.series.map((s, i) => wrap(
                <Chip logo={<TokenLogo symbol={s.label} src={data?.series[i]?.image} size={24} />} label={s.label} active={open === `swap:${i}`} onClick={() => toggle(`swap:${i}`)}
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

            {/* Wide screens set the range from the control on the chart card; this chip is its stand-in below 1100px */}
            {wrap(<Chip icon={Calendar} label={rangeLabel(spec.range, fmtDay)} caret active={open === 'range'} onClick={() => toggle('range')} />, 'range', <RangeMenu spec={spec} edit={edit} onClose={() => setOpen(null)} />, undefined, 'bld-range-chip')}

            <Chip icon={MessageSquare} label={spec.annotations.length ? String(spec.annotations.length) : '+'} active={open === 'notes'} onClick={() => toggle('notes')} title="Annotations" />

            <Chip icon={AlignLeft} label="Note" active={noteFocused || !!spec.aside} onClick={() => document.getElementById(NOTE_INPUT)?.focus()} title="Edit the note under the title" />
            {stats && <Chip icon={ChartColumn} label="Stats" active={stats.on} onClick={stats.onToggle} title="Show stats under the chart" />}

            {wrap(<Chip icon={MapPin} label={anchor ? `${anchorWord(anchor.kind)} · ${fmtDay(Date.parse(anchor.at) / 1000)}` : '+'} caret={!!anchor} active={open === 'anchor'} onClick={() => toggle('anchor')} />, 'anchor', (
                <Popover width={popW(320)} title="Anchor" onClose={() => setOpen(null)} padding={16}>
                    <SegmentedControl<AnchorKind | 'none'> fullWidth value={anchor?.kind ?? 'none'} options={[{ value: 'none', label: 'None' }, { value: 'called', label: 'Shared' }, { value: 'published', label: 'Published' }]}
                        onChange={k => edit(s => (k === 'none' ? without(s, 'anchor') : { ...s, anchor: { kind: k, at: s.anchor?.at ?? midpoint(s.range) } }))} />
                    {anchor && <TextField size="sm" type="datetime-local" aria-label="Anchor time (UTC)" mono value={anchor.at.slice(0, 16)} onChange={e => e.target.value && edit(s => (s.anchor ? { ...s, anchor: { ...s.anchor, at: `${e.target.value}:00Z` } } : s))} />}
                    <span style={{ font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>
                        {anchor?.kind === 'published' ? 'Marks the day your article went live. Times are UTC.' : 'Measures the move from this moment. Times are UTC.'}
                    </span>
                </Popover>
            ))}

            {wrap(<Chip icon={Wallet} label={spec.wallet ? short(spec.wallet.address) : '+'} active={!!spec.wallet || open === 'wallet'} onClick={() => toggle('wallet')} onRemove={spec.wallet ? () => edit(s => without(s, 'wallet')) : undefined} />, 'wallet', <WalletMenu spec={spec} edit={edit} />, 'right')}

            {wrap(<Chip dot={themeDot(spec.theme.mode)} label={THEME_NAMES[spec.theme.mode]} caret active={open === 'theme'} onClick={() => toggle('theme')} />, 'theme', (
                <Popover width={popW(320)} title="Theme" onClose={() => setOpen(null)} padding={16}>
                    <SegmentedControl fullWidth value={spec.theme.mode} options={THEME_OPTIONS} onChange={mode => edit(s => ({ ...s, theme: { ...s.theme, mode } }))} />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, font: '500 13px/18px var(--font-sans)' }}>
                        Candles
                        <Toggle label="Candles" checked={spec.theme.kind === 'candles'} disabled={spec.series.length > 1} onChange={on => edit(s => setCandles(s, on))} />
                    </div>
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
