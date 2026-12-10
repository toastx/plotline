"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { Info, Lock, LockOpen, MoveHorizontal, Repeat2 } from 'lucide-react';
import { LineChart, walk, type MiniSeries } from '@/components/ui/LineChart';
import type { AssetPrice } from '@plotline/types';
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

type Look = { name: string; pair: string; change: string; bg: string; ink: string; border: string; variant: 'heat' | 'hairline' | 'report'; big?: number; series: MiniSeries[] };
const s = (seed: number, end: number, vol: number) => walk(seed, 60, end, vol);
const LOOKS: Look[] = [
    { name: 'Heat', pair: 'BONK vs WIF', change: '+227%', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'heat', series: [{ name: 'BONK', values: s(7, 227, 30), color: '#758BFD' }, { name: 'WIF', values: s(12, 38, 24), color: '#AEB8FE' }] },
    { name: 'Hairline', pair: 'SOL', change: '+41.8%', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'hairline', series: [{ name: 'SOL', values: s(3, 42, 12), color: '#758BFD' }] },
    { name: 'Periwinkle field', pair: 'JUP', change: '+64%', bg: '#AEB8FE', ink: '#27187E', border: 'transparent', variant: 'report', series: [{ name: 'JUP', values: s(19, 64, 18), color: '#27187E' }] },
    { name: 'Editorial', pair: 'ETH / BTC', change: '−18.2%', bg: '#F1F2F6', ink: '#27187E', border: 'transparent', variant: 'hairline', big: 44, series: [{ name: 'ETH', values: s(23, -18, 6), color: '#27187E' }] },
    { name: 'Night', pair: 'POPCAT', change: '+312%', bg: '#0E0E11', ink: '#F1F2F6', border: 'transparent', variant: 'heat', series: [{ name: 'POPCAT', values: s(29, 312, 40), color: '#AEB8FE' }] },
    { name: 'Orange field', pair: 'WIF', change: '+38%', bg: '#FF8600', ink: '#27187E', border: 'transparent', variant: 'report', series: [{ name: 'WIF', values: s(31, 38, 16), color: '#27187E' }] },
    { name: 'Lavender', pair: 'JTO vs PYTH', change: '+22%', bg: '#F5F2FF', ink: '#3C315B', border: 'transparent', variant: 'hairline', series: [{ name: 'JTO', values: s(37, 22, 10), color: '#AB9FF2' }, { name: 'PYTH', values: s(43, -6, 9), color: '#3C315B' }] },
    { name: 'Report', pair: 'BONK vs WIF vs POPCAT', change: '3 tokens', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'report', big: 20, series: [{ name: 'BONK', values: s(7, 227, 30), color: '#758BFD' }, { name: 'WIF', values: s(12, 38, 24), color: '#AEB8FE' }, { name: 'POPCAT', values: s(53, 120, 30), color: '#FF8600' }] },
    { name: 'Ink field', pair: 'JUP', change: '+64%', bg: '#18181C', ink: '#FF8600', border: 'transparent', variant: 'report', series: [{ name: 'JUP', values: s(19, 64, 18), color: '#FF8600' }] },
];

/** Sticky strip of chart looks: vertical scroll drives it sideways, and the section stays pinned for exactly that distance. */
export function Gallery() {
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
                        {LOOKS.map(g => (
                            <div key={g.name} className="h3-look" style={{ background: g.bg, color: g.ink, borderColor: g.border }}>
                                <div className="h3-look-head">
                                    <span style={{ font: '500 14px/20px var(--font-sans)' }}>{g.pair}</span>
                                    <CountUp text={g.change} className="h3-look-big" style={g.big ? { fontSize: g.big } : undefined} />
                                </div>
                                <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}><LineChart series={g.series} variant={g.variant} width={292} height={150} /></div>
                                <span className="h3-mono" style={{ color: 'inherit', opacity: 0.8 }}>{g.name}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </section>
        </div>
    );
}
