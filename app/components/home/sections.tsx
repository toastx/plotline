"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { Info, Lock, LockOpen, MoveHorizontal, Repeat2 } from 'lucide-react';
import type { AssetPrice, Candle, ChartData, ChartSpec, ThemeMode, Variant } from '@plotline/types';
import { renderPlotlineSvg } from '@/lib/charts/plotline-svg';
import { THEME_NAMES, VARIANT_NAMES } from '@/lib/spec-edit';
import { DemoChart } from './DemoChart';
import { clamp01, countUp, prefersReducedMotion, useDragMarquee, useScrollFrame } from './fx';
import { CLASSES, badgeOf, cardsOf, formatChange, formatPrice, splitRows, sparklinePath } from './prices';
import { usePrices } from './usePrices';

/** Mono eyebrow, display heading and optional lede, revealed on scroll. */
function Head({ eyebrow, title, lede, aside }: { eyebrow: string; title: string; lede?: string; aside?: ReactNode }) {
    return (
        <div data-reveal="" className="h3-head">
            <div className="h3-stack" style={{ maxWidth: 760 }}>
                <span className="h3-mono">{eyebrow}</span>
                <h2 className="h3-h2">{title}</h2>
                {lede && <p className="h3-lede">{lede}</p>}
            </div>
            {aside}
        </div>
    );
}

/** Text that counts up from zero the first time it scrolls into view. */
function CountUp({ text, className, style }: { text: string; className?: string; style?: CSSProperties }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el || prefersReducedMotion()) return;
        let cancel: () => void = () => undefined;
        const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); cancel = countUp(el); } }, { threshold: 0.6 });
        io.observe(el);
        return () => { io.disconnect(); cancel(); };
    }, []);
    return <span ref={ref} className={className} style={style}>{text}</span>;
}

const SKELETON_CARDS = 8;

/** The card's 32px circle: the logo, or the tinted letter when there is none or it fails to load. */
function Badge({ asset, tint }: { asset: AssetPrice; tint: string }) {
    const [failed, setFailed] = useState(false);
    const badge = badgeOf(asset, failed);
    // eslint-disable-next-line @next/next/no-img-element -- remote CoinGecko logo, nothing for next/image to optimise
    return badge.kind === 'logo' ? <img className="h3-quote-badge" src={badge.src} alt="" onError={() => setFailed(true)} /> : <span className="h3-quote-badge" style={{ background: tint }}>{badge.letter}</span>;
}

/** One live card: badge, symbol, class, sparkline, price and 24h change. */
function QuoteCard({ asset }: { asset: AssetPrice }) {
    const { label, tint } = CLASSES[asset.class];
    const up = asset.change_24h_pct >= 0;
    return (
        <div className="h3-quote">
            <div className="h3-quote-head">
                <Badge asset={asset} tint={tint} />
                <div><b>{asset.symbol}</b><i>{label}</i></div>
            </div>
            <svg viewBox="0 0 224 48" height="48" style={{ display: 'block', width: '100%', overflow: 'visible' }} aria-hidden="true">
                <path d={sparklinePath(asset.sparkline)} fill="none" stroke={up ? '#3E4EC2' : '#B82E52'} strokeWidth="1.5" />
            </svg>
            <div className="h3-quote-foot">
                <span>{formatPrice(asset.price, asset.class)}</span>
                <b style={{ color: up ? 'var(--positive)' : 'var(--negative)' }}>{formatChange(asset.change_24h_pct)}</b>
            </div>
        </div>
    );
}

/** Stand-in card until the first prices arrive: shapes only, no numbers. */
const Skeleton = () => <div className="h3-quote h3-bone" aria-hidden="true"><i /><i /><i /></div>;

/** Two marquee rows of live prices that drift in opposite directions and can be dragged. */
export function Assets() {
    const track = useRef<HTMLDivElement>(null);
    const cards = cardsOf(usePrices());
    useDragMarquee(track);
    const rows = cards.length ? splitRows(cards) : [0, 1].map(() => Array.from({ length: SKELETON_CARDS }, () => null));
    return (
        <section id="assets" className="h3-assets">
            <Head eyebrow="01 / Assets" title="One prompt for every market." aside={<span className="h3-mono h3-hint"><MoveHorizontal size={14} />Drag to browse</span>} />
            <div ref={track} data-reveal="" data-enter="track" tabIndex={0} role="region" aria-label="Live prices. Drag or use the left and right arrow keys." aria-busy={!cards.length} className="h3-track">
                <div className="h3-rows">
                    {rows.map((row, r) => (
                        // Three copies so the row can wrap seamlessly
                        <div key={r} data-drift="" className="h3-row">
                            {[0, 1, 2].flatMap(copy => row.map((asset, i) => (asset ? <QuoteCard key={`${copy}${asset.symbol}`} asset={asset} /> : <Skeleton key={`${copy}${i}`} />)))}
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}

/** One half of the receipts crossfade: the price-locked card, or the same card with locking off. */
function Receipt({ locked, cardRef, changeRef }: { locked: boolean; cardRef: Ref<HTMLDivElement>; changeRef?: Ref<HTMLSpanElement> }) {
    return (
        <div ref={cardRef} className="h3-receipt">
            <div className="h3-receipt-top">
                <div className="h3-stack" style={{ opacity: locked ? 1 : 0.4 }}>
                    <span className="h3-label">{locked ? <><Lock size={13} />Price when shared · Oct 3</> : <><LockOpen size={13} />Price locking off</>}</span>
                    <span className="h3-figure">{locked ? '$0.0000214' : '—'}</span>
                </div>
                <div className="h3-stack">
                    <span className="h3-label"><i className="h3-live" />Price now</span>
                    <span className="h3-price"><span className="h3-figure">$0.0000700</span>{locked && <span ref={changeRef} className="h3-gain">+227% since shared</span>}</span>
                </div>
            </div>
            <div style={{ padding: '8px 16px 4px' }}>
                <DemoChart dataset="bonk-wif" shared={locked ? 'Shared · Oct 3' : undefined} plotHeight={260} chrome={false} />
            </div>
        </div>
    );
}

/**
 * Pinned section. While it is pinned, scrolling crossfades the unlocked and locked receipt (and flips the switch);
 * the switch also works by hand. Below 1100px nothing pins and the card flips once the section nears the top.
 */
export function Receipts() {
    const wrap = useRef<HTMLDivElement>(null);
    const off = useRef<HTMLDivElement>(null);
    const on = useRef<HTMLDivElement>(null);
    const change = useRef<HTMLSpanElement>(null);
    const [locked, setLocked] = useState(false);
    const blend = useRef({ now: 0, goal: 0, raf: 0, key: -1 });

    const apply = (t: number) => {
        if (!off.current || !on.current) return;
        off.current.style.opacity = String(1 - t);
        off.current.style.transform = `translateY(${-12 * t}px) scale(${1 - 0.02 * t})`;
        off.current.style.pointerEvents = t > 0.5 ? 'none' : '';
        on.current.style.opacity = String(t);
        on.current.style.transform = `translateY(${16 * (1 - t)}px) scale(${0.98 + 0.02 * t})`;
        on.current.style.pointerEvents = t > 0.5 ? '' : 'none';
    };
    const lockTo = (goal: number) => {
        const b = blend.current;
        b.goal = goal;
        if (prefersReducedMotion()) { b.now = goal; apply(goal); return; }
        if (b.raf) return;
        const step = () => {
            b.now += (b.goal - b.now) * 0.14;
            const done = Math.abs(b.goal - b.now) < 0.002;
            if (done) b.now = b.goal;
            b.raf = done ? 0 : requestAnimationFrame(step);
            apply(b.now);
        };
        b.raf = requestAnimationFrame(step);
    };
    useEffect(() => () => cancelAnimationFrame(blend.current.raf), []);
    useEffect(() => {
        const el = change.current;
        if (!locked || !el || prefersReducedMotion()) return;
        return countUp(el);
    }, [locked]);

    useScrollFrame(() => {
        const section = wrap.current?.firstElementChild;
        if (!wrap.current || !section) return;
        const w = wrap.current.getBoundingClientRect(), s = section.getBoundingClientRect();
        let goal = s.top < innerHeight * 0.3 ? 1 : 0;
        if (matchMedia('(min-width: 1100px)').matches) {
            const run = w.height - s.height;
            if (run <= 40) return;
            goal = clamp01(((s.top - w.top) / run - 0.15) / 0.55);
        }
        const key = Math.round(goal * 200);
        if (key === blend.current.key) return;
        blend.current.key = key;
        lockTo(goal);
        setLocked(goal > 0.5);
    });

    return (
        <div ref={wrap}>
            <section id="receipts" className="h3-receipts">
                <div data-reveal="" className="h3-stack" style={{ gap: 28 }}>
                    <span className="h3-mono">02 / Built-in receipts</span>
                    <h2 className="h3-h2">Every chart remembers when you shared it.</h2>
                    <p className="h3-lede" style={{ maxWidth: 540, fontSize: 18, lineHeight: '28px' }}>Static screenshots age poorly and are easy to fake. By default, Plotline locks in the price at the moment you share. When someone opens your chart days or months later, they see what happened since alongside where you called it. No edits, no cropped timelines, no arguments.</p>
                    <div className="h3-note"><Info size={16} /><span>Writing general commentary? Toggle price-locking off before you share.</span></div>
                </div>
                <div data-reveal="" data-enter="panel" className="h3-panel">
                    <div style={{ display: 'grid' }}>
                        <Receipt locked={false} cardRef={off} />
                        <Receipt locked cardRef={on} changeRef={change} />
                    </div>
                    <button type="button" role="switch" aria-checked={locked} className="h3-switch" onClick={() => { lockTo(locked ? 0 : 1); setLocked(!locked); }}>
                        Lock price on share
                        <span className="h3-track-sw" data-on={locked || undefined}><span /></span>
                    </button>
                </div>
            </section>
            <div className="h3-spacer" />
        </div>
    );
}

/** The three ways to publish, each with a small live-ish preview. */
export function Embeds() {
    const [ago, setAgo] = useState(12);
    useEffect(() => {
        const t = setInterval(() => setAgo(a => (a >= 29 ? 1 : a + 1)), 1000);
        return () => clearInterval(t);
    }, []);
    const card = (visual: ReactNode, tone: string, title: string, line: string) => (
        <div data-reveal="" data-enter="card" className="h3-card">
            <div className="h3-card-visual" data-tone={tone}>{visual}</div>
            <div className="h3-stack" style={{ padding: 28, gap: 16, flex: 1 }}>
                <span className="h3-card-title">{title}</span>
                <span className="h3-card-line">{line}</span>
            </div>
        </div>
    );
    return (
        <section id="export" className="h3-section">
            <Head eyebrow="03 / Live" title="Charts that stay live in whatever you publish with." />
            <div className="h3-cards">
                {card(
                    <>
                        <div><span className="h3-code-tag">&lt;iframe</span> src=<span className="h3-code-str">&quot;plotline.app/e/bonk-wif&quot;</span><br />  width=<span className="h3-code-str">&quot;100%&quot;</span> height=<span className="h3-code-str">&quot;420&quot;</span><span className="h3-code-tag">&gt;</span></div>
                        <div className="h3-code-ago"><i className="h3-live" style={{ background: '#3DD68C' }} />Updated {ago}s ago</div>
                    </>,
                    'code', 'Updates on its own', 'Prices keep moving after you publish. The chart follows them, so you never re-export.')}
                {card(
                    <>
                        <div className="h3-md">![BONK vs WIF](plotline.app/i/bonk-wif.png)</div>
                        <div className="h3-fresh"><Repeat2 size={14} />Same link, fresh image every time it loads</div>
                    </>,
                    'periwinkle', 'One link, always current', 'Paste the link once. Each time the page opens, the chart redraws with the latest data.')}
                {card(
                    <div className="h3-png">
                        <div className="h3-png-head"><span>BONK vs WIF</span><CountUp text="+227%" className="h3-gain" /></div>
                        <svg viewBox="0 0 240 90" style={{ width: '100%', height: 90, display: 'block' }}>
                            <line x1="0" x2="240" y1="70" y2="70" stroke="#27187E" strokeOpacity=".3" strokeDasharray="2 4" />
                            <path d="M0 70 C30 68 50 72 70 64 S110 60 130 40 S180 24 200 14 S230 10 240 6" fill="none" stroke="#758BFD" strokeWidth="2" strokeLinecap="round" />
                            <path d="M0 70 C40 72 70 66 100 62 S160 58 190 52 S230 50 240 48" fill="none" stroke="#AEB8FE" strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
                        </svg>
                        <span className="h3-mono" style={{ fontSize: 11, lineHeight: '14px' }}>bonk-vs-wif.png · 1600×900</span>
                    </div>,
                    'tint', 'Fits where you write', 'Newsletters, docs and blogs load it like any other image, so there is nothing to install.')}
            </div>
        </section>
    );
}

// beehiiv has no simple-icons logo, so it shows its initial
const PLATFORMS = ['X', 'Substack', 'Ghost', 'beehiiv', 'Notion', 'Discord', 'Telegram', 'Medium', 'GitHub', 'Obsidian', 'Reddit', 'Farcaster'] as const;

function Tile({ name }: { name: string }) {
    return (
        <div title={name} className="h3-logo">
            {name === 'beehiiv'
                ? <span>b</span>
                // eslint-disable-next-line @next/next/no-img-element -- tiny remote SVG, nothing for next/image to optimise
                : <img src={`https://cdn.simpleicons.org/${name.toLowerCase()}/27187E`} alt={name} width={40} height={40} loading="lazy" />}
        </div>
    );
}

/** Two counter-drifting rows of platform logos (CSS animation, three copies per row). */
export function Platforms() {
    const rows = [[...PLATFORMS], [...PLATFORMS].reverse()].map(r => [...r, ...r, ...r]);
    return (
        <section className="h3-section">
            <Head eyebrow="04 / Share anywhere" title="Made to look good anywhere" />
            <div data-reveal="" data-enter="fade" className="h3-marquees">
                {rows.map((names, r) => (
                    <div key={r} className="h3-marq" data-rev={r || undefined}>
                        {names.map((n, i) => <Tile key={i} name={n} />)}
                    </div>
                ))}
            </div>
        </section>
    );
}

/** Seeded random walk drifting to `end` percent: demo series for the gallery. */
function walk(seed: number, n: number, end: number, vol: number): number[] {
    let s = seed;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    let v = 0;
    const raw = [0];
    for (let i = 1; i < n; i++) { v += (r() - 0.5) * vol; raw.push(v); }
    return raw.map((x, i) => 100 + x - (raw[n - 1] * i) / (n - 1) + end * Math.pow(i / (n - 1), 1.4));
}

type Walk = { label: string; seed: number; end: number; vol: number };
/** The real options: the six styles in the light theme, then three more themes, each on another style. The tile label is the option's own name. */
const LOOKS: { label: string; title: string; variant: Variant; mode: ThemeMode; series: Walk[] }[] = [
    { label: VARIANT_NAMES.heat, title: 'BONK vs WIF', variant: 'heat', mode: 'light', series: [{ label: 'BONK', seed: 7, end: 227, vol: 30 }, { label: 'WIF', seed: 12, end: 38, vol: 24 }] },
    { label: VARIANT_NAMES.hairline, title: 'SOL', variant: 'hairline', mode: 'light', series: [{ label: 'SOL', seed: 3, end: 42, vol: 12 }] },
    { label: VARIANT_NAMES.report, title: 'JUP', variant: 'report', mode: 'light', series: [{ label: 'JUP', seed: 19, end: 64, vol: 18 }] },
    { label: VARIANT_NAMES.layers, title: 'SOL, ETH and BTC', variant: 'layers', mode: 'light', series: [{ label: 'SOL', seed: 3, end: 60, vol: 14 }, { label: 'ETH', seed: 23, end: 24, vol: 8 }, { label: 'BTC', seed: 41, end: 8, vol: 5 }] },
    { label: VARIANT_NAMES.curve, title: 'BONK vs WIF', variant: 'curve', mode: 'light', series: [{ label: 'BONK', seed: 7, end: 120, vol: 30 }, { label: 'WIF', seed: 12, end: -20, vol: 24 }] },
    { label: VARIANT_NAMES.bench, title: 'JTO vs PYTH', variant: 'bench', mode: 'light', series: [{ label: 'JTO', seed: 37, end: 32, vol: 12 }, { label: 'PYTH', seed: 43, end: -6, vol: 9 }] },
    { label: THEME_NAMES.dark, title: 'POPCAT', variant: 'layers', mode: 'dark', series: [{ label: 'POPCAT', seed: 29, end: 140, vol: 40 }, { label: 'MEW', seed: 53, end: 40, vol: 30 }] },
    { label: THEME_NAMES.ink, title: 'JUP', variant: 'report', mode: 'ink', series: [{ label: 'JUP', seed: 19, end: 64, vol: 18 }] },
    { label: THEME_NAMES.orange, title: 'WIF', variant: 'curve', mode: 'orange', series: [{ label: 'WIF', seed: 31, end: 38, vol: 16 }] },
];

const T0 = Date.UTC(2026, 8, 1) / 1000, DAY = 86400;
/** A tile's chart: the real SVG renderer on a spec and data made from the seeded walks (no API call; `id` keeps each tile's gradients and patterns its own). */
function lookChart(l: (typeof LOOKS)[number], i: number) {
    const series = l.series.map(w => ({ label: w.label, candles: walk(w.seed, 90, w.end, w.vol).map((v, j): Candle => [T0 + j * DAY, v, v, v, v, 1]) }));
    const data: ChartData = { resolution: 'day', series, events: [], stats: { last: 0, change_pct: 0, since_anchor_pct: null, since_anchor_pcts: series.map(() => null), volume_24h: 0 }, generated_at: T0 + 90 * DAY };
    const spec: ChartSpec = {
        v: 1, variant: l.variant, title: l.title, aspect: '4:3', annotations: [], theme: { mode: l.mode, accent: '#758BFD' },
        series: l.series.map(w => ({ kind: 'coin', id: w.label.toLowerCase(), label: w.label })), range: { from: new Date(T0 * 1000).toISOString(), to: null },
    };
    return renderPlotlineSvg(spec, data, { W: 600, k: 1, id: `look-${i}` });
}

/** Sticky strip of chart looks: vertical scroll drives it sideways, and the section stays pinned for exactly that distance. */
export function Gallery() {
    const charts = useMemo(() => LOOKS.map(lookChart), []);
    const wrap = useRef<HTMLDivElement>(null);
    const strip = useRef<HTMLDivElement>(null);
    const bar = useRef<HTMLSpanElement>(null);
    useScrollFrame(() => {
        const w = wrap.current, t = strip.current, section = w?.firstElementChild;
        if (!w || !t || !section || !t.parentElement) return;
        const dist = Math.max(0, t.scrollWidth - t.parentElement.clientWidth);
        const height = `${section.clientHeight + dist}px`;
        if (w.style.height !== height) w.style.height = height;
        const p = dist ? clamp01((section.getBoundingClientRect().top - w.getBoundingClientRect().top) / dist) : 0;
        t.style.transform = `translate3d(${-p * dist}px,0,0)`;
        if (bar.current) bar.current.style.transform = `scaleX(${p})`;
    });
    return (
        <div ref={wrap} style={{ position: 'relative' }}>
            <section id="gallery" className="h3-gallery">
                <Head eyebrow="05 / Styles" title="Any style you like." lede="Same sentence, a different look. Pick one or describe your own."
                    aside={<div className="h3-mono h3-hint"><span>Scroll</span><span className="h3-bar"><span ref={bar} /></span></div>} />
                <div data-reveal="" data-enter="fade">
                    <div ref={strip} className="h3-strip">
                        {charts.map((chart, i) => (
                            <figure key={LOOKS[i].label} className="h3-look">
                                <div className="h3-look-card">{chart}</div>
                                <figcaption className="h3-mono">{LOOKS[i].label}</figcaption>
                            </figure>
                        ))}
                    </div>
                </div>
            </section>
        </div>
    );
}
