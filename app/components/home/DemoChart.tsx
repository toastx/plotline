"use client";

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { Download, MapPin, TrendingUp } from 'lucide-react';
import { LOGOS } from '@/lib/logos';

type Token = { sym: string; seed: number; end: number; vol: number; jump: number; base: number };
type Dataset = { title: string; subtitle: string; start: [year: number, month: number, day: number]; days: number; note?: { day: number; label: string }; tokens: Token[] };
export type DatasetKey = 'bonk-wif' | 'popcat' | 'tslax' | 'bonk-wif-sol';


// Mock data only: the home page never calls the API
const DATASETS: Record<DatasetKey, Dataset> = {
    'bonk-wif': { title: 'BONK vs WIF', subtitle: 'since Oct 3', start: [2026, 9, 3], days: 63, note: { day: 34, label: 'Coinbase listing' },
        tokens: [{ sym: 'BONK', seed: 7, end: 227, vol: 15, jump: 34, base: 0.0000214 }, { sym: 'WIF', seed: 12, end: 38, vol: 11, jump: 30, base: 1.384 }] },
    'bonk-wif-sol': { title: 'BONK vs WIF vs SOL', subtitle: 'last 90 days', start: [2026, 8, 6], days: 90,
        tokens: [{ sym: 'BONK', seed: 21, end: 84, vol: 10, jump: 50, base: 0.0000381 }, { sym: 'WIF', seed: 12, end: 38, vol: 8, jump: 45, base: 1.384 }, { sym: 'SOL', seed: 4, end: 21, vol: 6, jump: 60, base: 197 }] },
    tslax: { title: 'TSLAx', subtitle: 'since October', start: [2026, 9, 1], days: 74,
        tokens: [{ sym: 'TSLAx', seed: 17, end: 26, vol: 5, jump: 70, base: 412 }] },
    popcat: { title: 'POPCAT', subtitle: 'last 90 days', start: [2026, 8, 6], days: 90,
        tokens: [{ sym: 'POPCAT', seed: 29, end: 142, vol: 14, jump: 55, base: 0.52 }] },
};

const COLORS = ['#758BFD', 'var(--accent-ink)', '#FF8600'];
const RANGES = ['1D', '7D', '1M', '3M', '1Y', 'ALL'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PAD = { l: 52, r: 12, t: 40, b: 28 };
const DAY_MS = 864e5;

/** Percent-change walk with a logistic jump near `jump`, pinned to 0 at the start and `end` at the finish. */
function percentSeries({ seed, end, vol, jump }: Token, n: number): number[] {
    let s = seed;
    const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const noise = [0];
    for (let i = 1; i < n; i++) noise.push(noise[i - 1] + (rand() - 0.5) * vol);
    const shape = (i: number) => (0.35 * i) / (n - 1) + 0.65 / (1 + Math.exp(-(i - jump) / 4.4));
    const [s0, s1] = [shape(0), shape(n - 1)];
    return noise.map((x, i) => (i === 0 ? 0 : (end * (shape(i) - s0)) / (s1 - s0) + (x - (noise[n - 1] * i) / (n - 1)) * Math.min(1, i / 8)));
}

const fmtPct = (v: number, digits = 0) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}%`;

/** Price split into a dimmed leading-zeros part and the significant digits. */
function splitPrice(p: number) {
    if (p >= 1) { const [a, b] = p.toFixed(2).split('.'); return { muted: '', strong: `$${a}`, tail: `.${b}` }; }
    const s = p.toFixed(Math.max(3, Math.ceil(-Math.log10(p)) + 2));
    const zeros = /^0\.0*/.exec(s)?.[0] ?? '';
    return { muted: `$${zeros}`, strong: s.slice(zeros.length), tail: '' };
}

/**
 * Home-page demo chart: an SVG plot with DOM overlays, on mock data.
 * `shared` is the label of the orange "called" marker; leave it out for no marker.
 * `chrome` shows the range toolbar and price readouts above the plot.
 */
export function DemoChart({ dataset, shared, plotHeight, chrome = true }: { dataset: DatasetKey; shared?: string; plotHeight: number; chrome?: boolean }) {
    const plot = useRef<HTMLDivElement>(null);
    const [W, setW] = useState(1100);
    useEffect(() => {
        const el = plot.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setW(w => (el.offsetWidth && Math.abs(el.offsetWidth - w) > 1 ? el.offsetWidth : w)));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const ds = DATASETS[dataset], H = plotHeight, n = ds.days * 2 + 1;
    const series = ds.tokens.map(t => ({ ...t, values: percentSeries(t, n) }));
    const all = [0, ...series.flatMap(s => s.values)];
    const lo0 = Math.min(...all), hi0 = Math.max(...all), span = hi0 - lo0 || 1;
    const lo = lo0 - span * 0.08, hi = hi0 + span * 0.04;
    const tick = [5, 10, 20, 25, 50, 100, 200, 500].find(s => span / s <= 4) ?? 1000;
    const X = (i: number) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
    const Y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
    const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');

    const [main] = series, bottom = H - PAD.b, last = main.values[n - 1];
    const yTicks = Array.from({ length: Math.floor((hi - Math.ceil(lo / tick) * tick) / tick + 1e-9) + 1 }, (_, i) => (Math.ceil(lo / tick) + i) * tick);
    const start = new Date(...ds.start).getTime();
    const dayStep = ds.days <= 70 ? 14 : 21;
    const xTicks = Array.from({ length: Math.floor((ds.days - 11) / dayStep) + 1 }, (_, i) => 7 + i * dayStep);
    const note = ds.note && { x: X(ds.note.day * 2), y: Y(main.values[ds.note.day * 2]), label: ds.note.label };

    return (
        <div className="dc" role="img" aria-label={`${ds.title} chart`}>
            <div className="dc-head">
                <span><b>{ds.title}</b> <span className="dc-dim">{ds.subtitle}</span></span>
                {chrome && (
                    <span className="dc-tools">
                        <span className="dc-ranges">{RANGES.map(r => <span key={r} data-on={r === 'ALL' || undefined}>{r}</span>)}</span>
                        <span className="dc-icon"><Download size={16} /></span>
                    </span>
                )}
            </div>
            {chrome && (
                <div className="dc-reads">
                    {series.map((s, i) => {
                        const p = splitPrice(s.base * (1 + s.values[n - 1] / 100));
                        return (
                            <div key={s.sym}>
                                <span className="dc-sym"><span style={{ background: COLORS[i] }} />{LOGOS[s.sym] && <Image src={LOGOS[s.sym]} alt="" width={16} height={16} />}{s.sym}</span>
                                <span className="dc-price">
                                    <span className="dc-big"><span className="dc-faint">{p.muted}</span>{p.strong}<span className="dc-faint">{p.tail}</span></span>
                                    <span className="dc-chg">{fmtPct(s.values[n - 1])}{shared && i === 0 ? ' since shared' : ''}</span>
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
            <div ref={plot} style={{ position: 'relative', width: '100%', height: H }}>
                <svg width={W} height={H} style={{ position: 'absolute', inset: 0, overflow: 'visible', display: 'block' }}>
                    <line x1={PAD.l} x2={W - PAD.r} y1={Y(0)} y2={Y(0)} stroke="var(--text-tertiary)" strokeOpacity=".35" strokeDasharray="2 4" />
                    {main.values.map((v, i) => <line key={i} x1={X(i)} x2={X(i)} y1={Y(v)} y2={bottom} stroke={COLORS[0]} strokeOpacity=".3" />)}
                    {shared && <line x1={X(0)} x2={X(0)} y1={PAD.t - 8} y2={bottom} stroke="#FF8600" strokeWidth="1.5" strokeDasharray="4 4" />}
                    {note && <line x1={note.x} x2={note.x} y1={28} y2={note.y} stroke="var(--text-tertiary)" strokeOpacity=".6" strokeDasharray="1 3" />}
                    {series[2] && <path d={path(series[2].values)} fill="none" stroke={COLORS[2]} strokeWidth="1.5" strokeDasharray="1 3" strokeLinecap="round" />}
                    {series[1] && <path d={path(series[1].values)} fill="none" stroke={COLORS[1]} strokeWidth="1.5" strokeDasharray="4 3" strokeLinejoin="round" />}
                    <path d={path(main.values)} fill="none" stroke={COLORS[0]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
                {yTicks.map(v => <span key={v} className="dc-tick" style={{ left: 0, top: Y(v), transform: 'translateY(-50%)' }}>{v === 0 ? '0%' : fmtPct(v)}</span>)}
                {xTicks.filter((_, i) => W >= 520 || i % 2 === 0).map(d => {
                    const date = new Date(start + d * DAY_MS);
                    return <span key={d} className="dc-tick" style={{ left: X(d * 2), bottom: 0, transform: 'translateX(-50%)' }}>{MONTHS[date.getMonth()]} {date.getDate()}</span>;
                })}
                {note && <span className="dc-pill" style={{ left: note.x, top: 4, transform: 'translateX(-50%)' }}><span className="dc-dot" />{note.label}</span>}
                {shared && (
                    <>
                        <span className="dc-pill" data-tone="call" style={{ left: X(0) + 8, top: 4 }}><MapPin size={12} />{shared}</span>
                        <span className="dc-pill" data-tone="gain" style={{ left: X(n - 1), top: Y(last), transform: 'translate(calc(-100% - 10px), -130%)' }}><TrendingUp size={12} />{fmtPct(last)} since shared</span>
                    </>
                )}
            </div>
        </div>
    );
}
