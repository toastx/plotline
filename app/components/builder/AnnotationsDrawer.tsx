"use client";
// Two-pane annotations drawer beside the chart card: left pane creates/edits annotations; right pane shows Suggested / News / Insights simultaneously.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Newspaper, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import { Button, TextField } from '@/components/ui/core';
import { SegmentedControl, Toggle } from '@/components/ui/forms';
import { insightsFrom, newsFrom, type Suggestion } from '@/lib/annotation-suggestions';
import { getNews, isAbort } from '@/lib/client-api';
import { fmtDay, fmtPrice, nearest } from '@/lib/charts/model';
import { swingMarks } from '@/lib/charts/plotline';
import { MAX_ANNOTATIONS, MAX_TEXT, iso, midpoint, rangeLabel, statsKey } from '@/lib/spec-edit';
import type { Edit } from './SpecChips';

/** The index of the annotation open to edit, or null for the create form. */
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
    const [draftShort, setDraftShort] = useState('');
    const [draftAt, setDraftAt] = useState('');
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
    const defaultAt = useMemo(() => midpoint(spec.range).slice(0, 16), [spec.range]);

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
        const short = draftShort.trim() || undefined;
        const at = draftAt ? `${draftAt}:00Z` : midpoint(spec.range);
        if (pending >= 0) patch(pending, { label, short });
        else if (!full) edit(sp => ({ ...sp, annotations: [...sp.annotations, { at, label, short }] }));
        setDraft('');
        setDraftShort('');
        setDraftAt('');
    };
    const day = (i: number) => fmtDay(Date.parse(notes[i].at) / 1000);
    const byTime = notes.map((_, i) => i).sort((a, b) => Date.parse(notes[a].at) - Date.parse(notes[b].at));
    const marks = swingMarks(spec.theme);

    // Price of each series at the selected note's time, so the note can be checked against the line
    const at = one >= 0 ? Date.parse(notes[one].at) / 1000 : 0;
    const prices = one >= 0 ? data.series.flatMap(s => {
        const t = s.candles.map(c => c[0]), j = nearest(t, at);
        return s.candles.length && Math.abs(t[j] - at) <= 2 * (t[t.length - 1] - t[0]) / Math.max(1, t.length - 1) ? [{ label: s.label, price: fmtPrice(s.candles[j][4]) }] : [];
    }) : [];

    return (
        // Beside the card, to its right (the stage makes room); the wipe and the scan line are in ui.css
        <aside role="complementary" aria-label="Annotations" className="bld-drawer" data-open={open || undefined} inert={!open}>
            {/* Left pane: create or edit annotations */}
            <div className="bld-drawer-pane">
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'space-between' }}>
                    {one >= 0 && <Button variant="ghost" size="sm" iconOnly icon={ArrowLeft} aria-label="Back" onClick={back} style={{ marginLeft: -8 }} />}
                    <span style={{ font: '500 16px/24px var(--font-sans)', ...clip, flex: 1 }}>
                        {one >= 0 ? 'Edit annotation' : <>Annotations <span style={mono}>{notes.length}/{MAX_ANNOTATIONS}</span></>}
                    </span>
                </div>

                {one >= 0 ? (
                    <>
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
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--border-hairline)' }}>
                            <TextField key={pending} size="sm" label="Create annotation" placeholder="Write your own, or click the chart" aria-label="New annotation" maxLength={MAX_TEXT} value={draft}
                                disabled={full && pending < 0} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
                            <TextField size="sm" label="Short label" placeholder="Optional when crowded" aria-label="New annotation short label" maxLength={MAX_TEXT} value={draftShort}
                                disabled={full && pending < 0} onChange={e => setDraftShort(e.target.value)} />
                            <TextField size="sm" mono label="Time (UTC)" type="datetime-local" aria-label="New annotation time (UTC)" value={draftAt || defaultAt}
                                disabled={full && pending < 0} onChange={e => setDraftAt(e.target.value)} />
                            <Button variant="secondary" size="sm" icon={Plus} disabled={!draft.trim() || (full && pending < 0)} onClick={submit}>Add annotation</Button>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16, font: '500 13px/18px var(--font-sans)' }}>
                            <span style={{ ...mono, flex: 1 }}>Mark on chart</span>
                            {(['highs', 'lows'] as const).map(k => (
                                <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                    {k === 'highs' ? 'High' : 'Low'}
                                    <Toggle label={`Mark the ${k === 'highs' ? 'high' : 'low'}`} checked={marks[k]} onChange={on => edit(sp => ({ ...sp, theme: { ...sp.theme, [k]: on } }))} />
                                </span>
                            ))}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0, overflowY: 'auto' }}>
                            {notes.length === 0
                                ? <span style={{ font: '400 13px/18px var(--font-sans)', color: 'var(--text-tertiary)' }}>No annotations yet. Add one above or pick from Suggested.</span>
                                : byTime.map(i => { const n = notes[i]; return (
                                    <div key={i} className="bld-note-row">
                                        <button type="button" className="bld-note-open" onClick={() => onView(i)}>
                                            <span style={{ width: 8, height: 8, flex: 'none', borderRadius: 9999, background: 'var(--text-primary)' }} />
                                            <span style={{ font: '500 13px/18px var(--font-sans)', ...clip, color: n.label ? undefined : 'var(--text-tertiary)' }}>{n.label || 'Name this note'}</span>
                                            <span style={{ ...mono, marginLeft: 'auto', whiteSpace: 'nowrap' }}>{day(i)}</span>
                                            <ChevronRight size={16} color="var(--text-tertiary)" />
                                        </button>
                                        <button type="button" className="bld-note-x" aria-label={`Remove ${n.label || 'note'} from chart`} onClick={() => remove(i)}><X size={14} /></button>
                                    </div>
                                ); })}
                        </div>
                    </>
                )}
            </div>

            {/* Right pane: suggested news and insights */}
            <div className="bld-drawer-pane">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                    <SegmentedControl size="sm" fullWidth value={tab} options={TABS} onChange={setTab} />
                    <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close annotations" onClick={onClose} />
                </div>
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
            </div>
        </aside>
    );
}
