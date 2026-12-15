"use client";
// Plotline Builder Annotations.dc.html: a drawer beside the chart card (the card narrows to make room). It lists the notes on the chart, suggests more and takes your own;
// a note opens in its own view to edit.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Newspaper, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import { Button, TextField } from '@/components/ui/core';
import { SegmentedControl } from '@/components/ui/forms';
import { insightsFrom, newsFrom, type Suggestion } from '@/lib/annotation-suggestions';
import { getNews, isAbort } from '@/lib/client-api';
import { fmtDay, fmtPrice, nearest } from '@/lib/charts/model';
import { MAX_ANNOTATIONS, MAX_TEXT, iso, midpoint, rangeLabel, statsKey } from '@/lib/spec-edit';
import type { Edit } from './SpecChips';

/** The index of the annotation open in its own view, or null for the list. */
export type NoteView = number | null;
type Tab = 'suggested' | 'news' | 'insights';
const TABS: { value: Tab; label: string }[] = [{ value: 'suggested', label: 'Suggested' }, { value: 'news', label: 'News' }, { value: 'insights', label: 'Insights' }];
const mono = { font: '400 12px/16px var(--font-mono)', color: 'var(--text-tertiary)' } as const;
type News = { status: 'loading' } | { status: 'error' } | { status: 'ready'; items: Suggestion[] };
const clip = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

export default function AnnotationsDrawer({ open, spec, data, edit, onClose, view, onView }: {
    open: boolean; spec: ChartSpec; data: ChartData; edit: Edit; onClose: () => void; view: NoteView; onView: (v: NoteView) => void;
}) {
    const [tab, setTab] = useState<Tab>('suggested');
    const [draft, setDraft] = useState('');
    const notes = spec.annotations, full = notes.length >= MAX_ANNOTATIONS;
    const insights = useMemo(() => insightsFrom(data), [data]);
    // Headlines for the chart's series and range, fetched while the drawer is open and kept per key
    const key = statsKey(spec);
    const [got, setGot] = useState<{ key: string; news: News } | null>(null);
    const news: News = got?.key === key ? got.news : { status: 'loading' };
    useEffect(() => {
        if (!open || (got?.key === key && got.news.status === 'ready')) return;
        const ac = new AbortController();
        getNews({ series: spec.series, from: spec.range.from, to: spec.range.to }, ac.signal).then(
            r => setGot({ key, news: { status: 'ready', items: newsFrom(r.items) } }),
            (e: unknown) => { if (!isAbort(e)) setGot({ key, news: { status: 'error' } }); },
        );
        return () => ac.abort();
        // `key` is what the request depends on; the rest of the spec is cosmetic here
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, key]);
    const items = [...insights, ...(news.status === 'ready' ? news.items : [])].sort((a, b) => a.t - b.t).filter(s => tab === 'suggested' || (tab === 'insights') === (s.type === 'insight'));
    const status = tab !== 'insights' && news.status !== 'ready' ? (news.status === 'loading' ? 'Loading news…' : "Couldn't load news.")
        : items.length === 0 ? (tab === 'news' ? 'No headlines in this range.' : 'Nothing notable in this range.') : null;
    const pending = notes.findIndex(a => !a.label.trim());   // a note placed by clicking the chart, still to be named
    const one = view !== null && view < notes.length ? view : -1;

    const same = (s: Suggestion) => (a: ChartSpec['annotations'][number]) => a.at === iso(s.t * 1000) && a.label === s.title.slice(0, MAX_TEXT);
    const toggle = (s: Suggestion) => edit(sp => (sp.annotations.some(same(s))
        ? { ...sp, annotations: sp.annotations.filter(a => !same(s)(a)) }
        : sp.annotations.length >= MAX_ANNOTATIONS ? sp : { ...sp, annotations: [...sp.annotations, { at: iso(s.t * 1000), label: s.title.slice(0, MAX_TEXT), short: s.short.slice(0, MAX_TEXT) }] }));
    const patch = (i: number, p: Partial<ChartSpec['annotations'][number]>) => edit(sp => ({ ...sp, annotations: sp.annotations.map((a, j) => (j === i ? { ...a, ...p } : a)) }));
    const remove = (i: number) => {
        edit(sp => ({ ...sp, annotations: sp.annotations.filter((_, j) => j !== i) }));
        onView(null);
    };
    const back = () => onView(null);
    const submit = () => {
        const label = draft.trim();
        if (!label) return;
        if (pending >= 0) patch(pending, { label });
        else if (!full) edit(sp => ({ ...sp, annotations: [...sp.annotations, { at: midpoint(sp.range), label }] }));
        setDraft('');
    };
    const day = (i: number) => fmtDay(Date.parse(notes[i].at) / 1000);

    const row = (i: number) => (
        <div key={i} className="bld-note-row">
            <button type="button" className="bld-note-open" onClick={() => onView(i)}>
                <span style={{ width: 8, height: 8, flex: 'none', borderRadius: 9999, background: 'var(--text-primary)' }} />
                <span style={{ font: '500 13px/18px var(--font-sans)', ...clip, color: notes[i].label ? undefined : 'var(--text-tertiary)' }}>{notes[i].label || 'Name this note'}</span>
                <span style={{ ...mono, marginLeft: 'auto', whiteSpace: 'nowrap' }}>{day(i)}</span>
                <ChevronRight size={16} color="var(--text-tertiary)" />
            </button>
            <button type="button" className="bld-note-x" aria-label={`Remove ${notes[i].label || 'note'} from chart`} onClick={() => remove(i)}><X size={14} /></button>
        </div>
    );
    const head = (title: string, onBack?: () => void) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'space-between' }}>
            {onBack && <Button variant="ghost" size="sm" iconOnly icon={ArrowLeft} aria-label="Back" onClick={onBack} style={{ marginLeft: -8 }} />}
            <span style={{ font: '500 16px/24px var(--font-sans)', ...clip, flex: 1 }}>{title}</span>
            <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close annotations" onClick={onClose} />
        </div>
    );

    // Price of each series at the note's time, so the note can be checked against the line
    const at = one >= 0 ? Date.parse(notes[one].at) / 1000 : 0;
    const prices = one >= 0 ? data.series.flatMap(s => {
        const t = s.candles.map(c => c[0]), j = nearest(t, at);
        return s.candles.length && Math.abs(t[j] - at) <= 2 * (t[t.length - 1] - t[0]) / Math.max(1, t.length - 1) ? [{ label: s.label, price: fmtPrice(s.candles[j][4]) }] : [];
    }) : [];

    return (
        // Beside the card, to its right (the stage makes room); the wipe and the scan line are in ui.css
        <aside role="complementary" aria-label="Annotations" className="bld-drawer" data-open={open || undefined} inert={!open}>
            {one >= 0 ? (
                <>
                    {head('Annotation', back)}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0, overflowY: 'auto' }}>
                        <TextField key={one} size="sm" label="Text" autoFocus={!notes[one].label} aria-label="Annotation text" placeholder="Add a note" maxLength={MAX_TEXT} value={notes[one].label} onChange={e => patch(one, { label: e.target.value })} hint={`${notes[one].label.length}/${MAX_TEXT}. Shown on the chart.`} />
                        <TextField size="sm" label="Short label" aria-label="Annotation short label" placeholder="Used when the chart is crowded (optional)" maxLength={MAX_TEXT} value={notes[one].short ?? ''} onChange={e => patch(one, { short: e.target.value || undefined })} />
                        <TextField size="sm" mono label="Time (UTC)" type="datetime-local" aria-label="Annotation time (UTC)" value={notes[one].at.slice(0, 16)} onChange={e => e.target.value && patch(one, { at: `${e.target.value}:00Z` })} />
                        {prices.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 12, borderRadius: 10, background: 'var(--surface-2)' }}>
                                <span style={mono}>Price at {fmtDay(at)}, {new Date(at * 1000).toISOString().slice(11, 16)} UTC</span>
                                {prices.map(p => <span key={p.label} style={{ display: 'flex', justifyContent: 'space-between', font: '500 13px/18px var(--font-sans)' }}>{p.label}<span style={{ font: '400 13px/18px var(--font-mono)' }}>{p.price}</span></span>)}
                            </div>
                        )}
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
                        <Button variant="ghost" size="sm" icon={Trash2} onClick={() => remove(one)}>Remove</Button>
                        <Button variant="secondary" size="sm" onClick={back}>Done</Button>
                    </div>
                </>
            ) : (
                <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ font: '500 16px/24px var(--font-sans)' }}>Annotations <span style={mono}>{notes.length}/{MAX_ANNOTATIONS}</span></span>
                        <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close annotations" onClick={onClose} />
                    </div>
                    <SegmentedControl size="sm" fullWidth value={tab} options={TABS} onChange={setTab} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto', flex: 'none' }}>{notes.map((_, i) => row(i))}</div>
                    <span style={mono}>{spec.series.map(s => s.label).join(', ')} · {rangeLabel(spec.range, fmtDay)} · {items.length} found</span>

                    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflowY: 'auto', marginTop: -6 }}>
                        {items.map(s => {
                            const on = notes.some(same(s)), Icon = s.type === 'news' ? Newspaper : Sparkles;
                            return (
                                <div key={`${s.t}-${s.title}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 32px', gap: 12, padding: '12px 0', borderTop: '1px solid var(--border-hairline)' }}>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                                        <span style={{ ...mono, display: 'flex', alignItems: 'center', gap: 6 }}><Icon size={12} color="var(--cornflower)" />{s.type === 'news' ? `News · ${fmtDay(s.t)} · ${s.source}` : `Insight · ${fmtDay(s.t)}`}</span>
                                        <span style={{ font: '500 14px/20px var(--font-sans)', textWrap: 'pretty' }}>{s.type === 'news' ? <a href={s.url} target="_blank" rel="noopener noreferrer" className="bld-news-link">{s.title}</a> : s.title}</span>
                                        {s.desc && <span style={{ font: '400 13px/18px var(--font-sans)', color: 'var(--text-tertiary)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{s.desc}</span>}
                                    </div>
                                    <button type="button" aria-label={on ? 'Remove from chart' : 'Add to chart'} aria-pressed={on} disabled={!on && full} onClick={() => toggle(s)} style={{
                                        width: 32, height: 32, boxSizing: 'border-box', borderRadius: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'inherit',
                                        border: `1px solid ${on ? 'var(--accent-fill)' : 'var(--border-hairline)'}`, background: on ? 'var(--accent-fill)' : 'transparent', transition: 'background var(--dur-state) var(--ease-state)',
                                    }}>{on ? <Check size={16} /> : <Plus size={16} />}</button>
                                </div>
                            );
                        })}
                        {status && <span role="status" style={{ font: '400 13px/18px var(--font-sans)', color: 'var(--text-tertiary)', paddingTop: 12, borderTop: '1px solid var(--border-hairline)' }}>{status}</span>}
                    </div>

                    <TextField key={pending} size="sm" icon={Pencil} placeholder="Write your own, or click the chart" aria-label="New annotation" maxLength={MAX_TEXT} value={draft}
                        disabled={full && pending < 0} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
                </>
            )}
        </aside>
    );
}
