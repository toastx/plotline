"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref, type SyntheticEvent } from 'react';
import { ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import './ui.css';

type PromptMark = { from: string; to: string };

/** Sentence input. Names in `tickers` get the soft highlight pill; `marks` show a typo underlined with its "→ BONK" correction. */
export function PromptInput({ value, onChange, onSubmit, tickers = [], marks = [], placeholder = 'BONK vs WIF since October', disabled, autoFocus, style, ariaLabel = 'Describe your chart', formRef }: {
    value: string;
    onChange?: (v: string) => void;
    onSubmit?: (v: string) => void;
    tickers?: string[];
    marks?: PromptMark[];
    placeholder?: string;
    disabled?: boolean;
    autoFocus?: boolean;
    style?: CSSProperties;
    ariaLabel?: string;
    /** The <form> element, for measuring (the home -> builder glide). */
    formRef?: Ref<HTMLFormElement>;
}) {
    const mirror = useMemo(() => {
        const names = tickers.map(t => t.replace(/[$]/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
        const hit = (text: string, key: string) => {
            if (!names.length || !text) return [<span key={key}>{text}</span>];
            return text.split(new RegExp(`(\\$?\\b(?:${names.join('|')})\\b)`, 'gi')).map((p, i) => (i % 2 === 1 ? <span key={`${key}${i}`} className="ui-prompt-hit">{p}</span> : <span key={`${key}${i}`}>{p}</span>));
        };
        const out: ReactNode[] = [];
        let rest = value;
        marks.forEach((m, k) => {
            const at = rest.toLowerCase().indexOf(m.from.toLowerCase());
            if (at < 0) return;
            out.push(...hit(rest.slice(0, at), `t${k}`), <span key={`m${k}`} className="ui-prompt-unsure">{rest.slice(at, at + m.from.length)}</span>, <span key={`f${k}`} className="ui-prompt-fix">→ {m.to}</span>);
            rest = rest.slice(at + m.from.length);
        });
        out.push(...hit(rest, 'end'));
        return out;
    }, [value, tickers, marks]);
    const shown = useRef<HTMLDivElement>(null); // the mirror's text: the input scrolls its own (transparent) text to the caret, this follows it
    const follow = (e: SyntheticEvent<HTMLInputElement>) => { if (shown.current) shown.current.style.transform = `translateX(${-e.currentTarget.scrollLeft}px)`; };
    return (
        <form ref={formRef} className="ui-prompt" style={style} onSubmit={e => { e.preventDefault(); if (value.trim()) onSubmit?.(value); }}>
            <div aria-hidden="true" className="ui-prompt-text ui-prompt-mirror"><div ref={shown}>{mirror}</div></div>
            <input className="ui-prompt-text" value={value} disabled={disabled} placeholder={placeholder} autoFocus={autoFocus} aria-label={ariaLabel} onChange={e => onChange?.(e.target.value)} onScroll={follow} onSelect={follow} onInput={follow} />
            <button type="submit" className="ui-prompt-submit" aria-label="Make chart" disabled={disabled || !value.trim()}><ArrowUp size={20} /></button>
        </form>
    );
}

export function SegmentedControl<T extends string>({ options, value, onChange, fullWidth, size, style }: {
    options: (T | { value: T; label: ReactNode })[];
    value: T;
    onChange?: (v: T) => void;
    fullWidth?: boolean;
    /** `sm`: the compact 32px control of the builder. */
    size?: 'sm';
    style?: CSSProperties;
}) {
    return (
        <div role="radiogroup" className="ui-seg" data-full={fullWidth || undefined} data-size={size} style={style}>
            {options.map(o => {
                const val = typeof o === 'string' ? o : o.value, lab = typeof o === 'string' ? o : o.label;
                return <button key={val} type="button" role="radio" aria-checked={val === value} onClick={() => onChange?.(val)}>{lab}</button>;
            })}
        </div>
    );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
    return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="ui-toggle" onClick={() => onChange(!checked)}><span /></button>;
}

// 12 hues at three depths, then the brand colours and a few greys that read on light and dark.
const SWATCHES = [
    '#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16', '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899',
    '#FCA5A5', '#FDBA74', '#FCD34D', '#FDE047', '#BEF264', '#86EFAC', '#5EEAD4', '#67E8F9', '#93C5FD', '#A5B4FC', '#C4B5FD', '#F9A8D4',
    '#B91C1C', '#C2410C', '#B45309', '#A16207', '#4D7C0F', '#15803D', '#0F766E', '#0E7490', '#1D4ED8', '#4338CA', '#6D28D9', '#BE185D',
    '#758BFD', '#AEB8FE', '#FF8600', '#4CE0B3', '#FF6B8E', '#27187E', '#D4D4D8', '#A1A1AA', '#71717A', '#52525B',
];
const HEX = /^#[0-9a-f]{6}$/i;
/** Swatch grid + native colour input + hex field; only a valid #RRGGBB is committed. */
export function AccentPicker({ value, onChange, compact }: { value: string; onChange: (hex: string) => void; compact?: boolean }) {
    const [hex, setHex] = useState(value);
    useEffect(() => setHex(value), [value]);
    const commit = (v: string) => { setHex(v); if (HEX.test(v)) onChange(v.toUpperCase()); };
    const dot = compact ? 18 : 22;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 8 : 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: compact ? 4 : 6 }}>
                {SWATCHES.map(c => (
                    <button key={c} type="button" aria-label={c} onClick={() => onChange(c)}
                        style={{ width: '100%', aspectRatio: '1', padding: 0, borderRadius: 999, background: c, cursor: 'pointer', border: '1px solid var(--border-hairline)', boxShadow: c.toUpperCase() === value.toUpperCase() ? '0 0 0 2px var(--surface-3), 0 0 0 4px var(--text-primary)' : 'none' }} />
                ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: compact ? 34 : 40, padding: '0 14px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border-hairline)', background: 'var(--surface-1)' }}>
                <label style={{ position: 'relative', flex: 'none', width: dot, height: dot, borderRadius: 99, border: '2px solid transparent', cursor: 'pointer', background: `linear-gradient(${value}, ${value}) padding-box, conic-gradient(red, yellow, lime, aqua, blue, magenta, red) border-box` }}>
                    <input type="color" aria-label="Pick any colour" value={value.toLowerCase()} onChange={e => commit(e.target.value)}
                        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }} />
                </label>
                <input aria-label="Hex colour" value={hex} onChange={e => commit(e.target.value)}
                    style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', color: 'var(--text-primary)', font: `400 ${compact ? 13 : 14}px/20px var(--font-mono)`, textTransform: 'uppercase' }} />
            </div>
        </div>
    );
}

const PRESETS = ['7D', '30D', '90D', '1Y', '2Y', 'Live'] as const;
type RangePreset = (typeof PRESETS)[number];
const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

/** Preset pills plus a From/To calendar. Presets and picked ranges are reported through the callbacks (UTC dates, YYYY-MM-DD). */
export function DateRangePicker({ preset, onPreset, from, to, onRange }: {
    preset?: RangePreset;
    onPreset: (p: RangePreset) => void;
    from?: string;
    to?: string | null;
    onRange: (from: string, to: string) => void;
}) {
    const [month, setMonth] = useState(() => { const d = to ? new Date(to) : new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); });
    const [pick, setPick] = useState<{ from: Date | null; to: Date | null }>({ from: from ? new Date(from) : null, to: to ? new Date(to) : null });
    const y = month.getUTCFullYear(), m = month.getUTCMonth();
    const first = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7, days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const cells = Array.from({ length: first + days }, (_, i) => (i < first ? null : new Date(Date.UTC(y, m, i - first + 1))));
    const click = (d: Date) => {
        const n = !pick.from || pick.to ? { from: d, to: null } : d < pick.from ? { from: d, to: pick.from } : { from: pick.from, to: d };
        setPick(n);
        if (n.from && n.to) onRange(iso(n.from), iso(n.to));
    };
    const inRange = (d: Date) => pick.from && pick.to && d >= pick.from && d <= pick.to;
    const isEnd = (d: Date) => (pick.from && +d === +pick.from) || (pick.to && +d === +pick.to);
    const field = (label: string, v: string) => (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ font: '500 12px/16px var(--font-sans)', color: 'var(--text-tertiary)' }}>{label}</span>
            <span style={{ height: 40, display: 'flex', alignItems: 'center', padding: '0 14px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border-hairline)', background: 'var(--surface-1)', font: '400 14px/20px var(--font-mono)', color: v ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>{v || 'YYYY-MM-DD'}</span>
        </div>
    );
    const nav: CSSProperties = { width: 32, height: 32, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text-primary)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' };
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {PRESETS.map(p => (
                    <button key={p} type="button" onClick={() => onPreset(p)} style={{ height: 32, padding: '0 14px', borderRadius: 999, border: 0, cursor: 'pointer', background: p === preset ? 'var(--accent-fill)' : 'var(--surface-2)', color: p === preset ? 'var(--on-accent-fill)' : 'var(--text-primary)', font: '500 14px/20px var(--font-sans)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {p === 'Live' && <span style={{ width: 6, height: 6, borderRadius: 9, background: 'var(--accent-highlight)' }} />}{p}
                    </button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>{field('From', iso(pick.from))}{field('To', pick.to ? iso(pick.to) : to === null ? 'Live' : '')}</div>
            <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(Date.UTC(y, m - 1, 1)))} style={nav}><ChevronLeft size={16} /></button>
                    <span style={{ font: '500 14px/20px var(--font-sans)' }}>{month.toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
                    <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(Date.UTC(y, m + 1, 1)))} style={nav}><ChevronRight size={16} /></button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 2 }}>
                    {DOW.map((d, i) => <span key={`h${i}`} style={{ textAlign: 'center', font: '400 12px/28px var(--font-mono)', color: 'var(--text-tertiary)' }}>{d}</span>)}
                    {cells.map((d, i) => d ? (
                        <button key={i} type="button" onClick={() => click(d)} style={{ height: 36, border: 0, cursor: 'pointer', font: '400 13px/1 var(--font-mono)', borderRadius: isEnd(d) ? 999 : 0, background: isEnd(d) ? 'var(--accent-fill)' : inRange(d) ? 'var(--surface-2)' : 'transparent', color: isEnd(d) ? 'var(--on-accent-fill)' : 'var(--text-primary)' }}>{d.getUTCDate()}</button>
                    ) : <span key={i} />)}
                </div>
            </div>
        </div>
    );
}
