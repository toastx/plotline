"use client";

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FlipFrom } from '@/components/builder/Builder';
import { ArrowLeft, ArrowRight, BookOpen, Code, FileText, FileText as FileTextIcon, Image as ImageIcon, MapPin, MessageSquare, Send, TrendingUp, Mail } from 'lucide-react';
import { Badge, Button, Card, type IconType } from '@/components/ui/core';
import { XLogo } from '@/components/ui/icons';
import { LineChart, walk, type MiniSeries } from '@/components/ui/LineChart';
import { PromptInput } from '@/components/ui/forms';
import SiteHeader from '@/components/site/SiteHeader';
import { useAccount } from '@/lib/account';
import HeroBackground from './HeroBackground';

const GHOSTS = [
    'BONK vs WIF since October, mark the Coinbase listing',
    'SOL over the last three months',
    'How has JUP done this year?',
    'WIF since the day it hit $1',
];
const TICKERS = ['BONK', 'WIF', 'SOL', 'JUP', 'JTO'];
const MUTED = '#4B4284';

const WRITERS: { icon: IconType; title: string; line: string; platforms: string[] }[] = [
    { icon: ImageIcon, title: 'Image', line: 'A flat PNG that drops into any newsletter.', platforms: ['Substack', 'Medium'] },
    { icon: Code, title: 'Embed', line: 'A live chart that keeps updating after you publish.', platforms: ['Ghost', 'beehiiv', 'Notion'] },
    { icon: FileTextIcon, title: 'Markdown', line: 'An image link that refreshes in READMEs and notes.', platforms: ['GitHub', 'Obsidian'] },
];
// Share model: the price is remembered when you share (on by default), so "callers" see steps about that, not a Call it button
const CALLERS = [
    { n: '01', title: 'Share it', line: 'Your chart remembers today’s price the moment you share.' },
    { n: '02', title: 'Post anywhere', line: 'One link. The card unfurls with your stamp on it.' },
    { n: '03', title: 'Proof, live', line: '“+227% since shared”, updating for anyone who opens it.' },
];
const PLATFORMS: { name: string; icon: IconType }[] = [
    { name: 'X', icon: XLogo }, { name: 'Substack', icon: Mail }, { name: 'Ghost', icon: FileText }, { name: 'beehiiv', icon: Send },
    { name: 'Notion', icon: BookOpen }, { name: 'Discord', icon: MessageSquare }, { name: 'Telegram', icon: Send },
];

type Style = { name: string; pair: string; change: string; bg: string; ink: string; border: string; variant: 'heat' | 'hairline' | 'report'; big?: string; series: MiniSeries[] };
const s = (seed: number, end: number, vol: number) => walk(seed, 60, end, vol);
const STYLES: Style[] = [
    { name: 'Heat', pair: 'BONK vs WIF', change: '+227%', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'heat', series: [{ name: 'BONK', values: s(7, 227, 30), color: '#758BFD' }, { name: 'WIF', values: s(12, 38, 24), color: '#AEB8FE' }] },
    { name: 'Hairline', pair: 'SOL', change: '+41.8%', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'hairline', series: [{ name: 'SOL', values: s(3, 42, 12), color: '#758BFD' }] },
    { name: 'Periwinkle field', pair: 'JUP', change: '+64%', bg: '#AEB8FE', ink: '#27187E', border: 'transparent', variant: 'report', series: [{ name: 'JUP', values: s(19, 64, 18), color: '#27187E' }] },
    { name: 'Editorial', pair: 'ETH / BTC', change: '−18.2%', bg: '#F1F2F6', ink: '#27187E', border: 'transparent', variant: 'hairline', big: '44px', series: [{ name: 'ETH', values: s(23, -18, 6), color: '#27187E' }] },
    { name: 'Night', pair: 'POPCAT', change: '+312%', bg: '#0E0E11', ink: '#F1F2F6', border: 'transparent', variant: 'heat', series: [{ name: 'POPCAT', values: s(29, 312, 40), color: '#AEB8FE' }] },
    { name: 'Orange field', pair: 'WIF', change: '+38%', bg: '#FF8600', ink: '#27187E', border: 'transparent', variant: 'report', series: [{ name: 'WIF', values: s(31, 38, 16), color: '#27187E' }] },
    { name: 'Lavender', pair: 'JTO vs PYTH', change: '+22%', bg: '#F5F2FF', ink: '#3C315B', border: 'transparent', variant: 'hairline', series: [{ name: 'JTO', values: s(37, 22, 10), color: '#AB9FF2' }, { name: 'PYTH', values: s(43, -6, 9), color: '#3C315B' }] },
    { name: 'Minimal', pair: 'SOL', change: '$238.40', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'hairline', big: '28px', series: [{ name: 'SOL', values: s(47, 30, 10), color: '#27187E' }] },
    { name: 'Report', pair: 'BONK vs WIF vs POPCAT', change: '3 tokens', bg: '#FFFFFF', ink: '#27187E', border: 'rgba(39,24,126,.12)', variant: 'report', big: '20px', series: [{ name: 'BONK', values: s(7, 227, 30), color: '#758BFD' }, { name: 'WIF', values: s(12, 38, 24), color: '#AEB8FE' }, { name: 'POPCAT', values: s(53, 120, 30), color: '#FF8600' }] },
    { name: 'Ink field', pair: 'JUP', change: '+64%', bg: '#18181C', ink: '#FF8600', border: 'transparent', variant: 'report', series: [{ name: 'JUP', values: s(19, 64, 18), color: '#FF8600' }] },
];

const h2 = { margin: 0, font: '400 var(--display-2-size)/var(--display-2-lh) var(--font-sans)', letterSpacing: 'var(--display-2-track)' } as const;
const sub = { margin: 0, font: '400 20px/30px var(--font-sans)', color: MUTED } as const;

function SectionHead({ title, line, aside }: { title: string; line: string; aside?: ReactNode }) {
    return (
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 900 }}>
                <h2 style={h2}>{title}</h2>
                <p style={sub}>{line}</p>
            </div>
            {aside}
        </div>
    );
}

const badge = { position: 'absolute', display: 'flex', alignItems: 'center', gap: 6, pointerEvents: 'none', borderRadius: 9999, color: '#3C315B' } as const;

/** The marketing home. Submitting a sentence hands it to the builder. */
export default function Landing({ onSubmit, leaving = null, entering = false, frozenTop = 0 }: {
    /** `from` is where the submitted prompt sat on screen, for the builder's glide. */
    onSubmit: (prompt: string, from: FlipFrom, which: 'hero' | 'close') => void;
    /** Which prompt was submitted while the page is leaving (it hides; the builder's bar takes over). */
    leaving?: 'hero' | 'close' | null;
    entering?: boolean;
    /** Scroll position to freeze the page at while leaving. */
    frozenTop?: number;
}) {
    const account = useAccount();
    const [ghost, setGhost] = useState(0);
    const [hero, setHero] = useState('');
    const [close, setClose] = useState('');
    const [roomy, setRoomy] = useState(false);
    const gallery = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const t = setInterval(() => setGhost(g => (g + 1) % GHOSTS.length), 3600);
        const size = () => setRoomy(window.innerWidth >= 1100 && window.innerHeight >= 720);
        size();
        window.addEventListener('resize', size);
        return () => { clearInterval(t); window.removeEventListener('resize', size); };
    }, []);
    const scroll = (dir: number) => gallery.current?.scrollBy({ left: dir * 360, behavior: 'smooth' });
    const heroBox = useRef<HTMLDivElement>(null), closeBox = useRef<HTMLDivElement>(null);
    const prompt = (value: string, set: (v: string) => void, which: 'hero' | 'close', ref: typeof heroBox) => (
        <div ref={ref} style={{ width: 'min(640px, 100%)', zoom: 1.25, visibility: leaving === which ? 'hidden' : undefined }}>
            <PromptInput value={value} onChange={set} onSubmit={v => { const r = ref.current?.querySelector('form')?.getBoundingClientRect(); onSubmit(v, r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: 720, height: 56 }, which); }} tickers={TICKERS} placeholder={GHOSTS[ghost]} />
        </div>
    );

    return (
        <div className="lnd" data-leaving={leaving ? true : undefined} data-entering={entering ? true : undefined}
            style={{ background: '#FFFFFF', color: 'var(--text-primary)', minHeight: '100vh', ...(leaving ? { position: 'fixed', left: 0, right: 0, top: -frozenTop, zIndex: 20 } : null) }}>
            <section style={{ position: 'relative', minHeight: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-tint)' }}>
                <div className="lnd-bg"><HeroBackground variant="ribbons" /></div>
                {roomy && (
                    <>
                        <div style={{ ...badge, left: '4%', top: 'max(14%, 104px)', height: 32, padding: '0 14px', background: '#FFFFFF', border: '1px solid rgba(39,24,126,.12)', font: '500 13px/16px var(--font-sans)', color: 'var(--positive)' }}><TrendingUp size={14} />+227% since shared</div>
                        <div style={{ ...badge, right: '5%', top: 'max(11%, 92px)', height: 28, padding: '0 12px', background: '#E2DFFE', font: '500 12px/16px var(--font-sans)', opacity: 0.9 }}><MapPin size={12} />Coinbase listing</div>
                        <div style={{ ...badge, right: '7%', bottom: '9%', height: 32, padding: '0 14px', background: '#FFFFFF', border: '1px solid rgba(39,24,126,.12)', font: '400 12px/16px var(--font-mono)' }}>Shared at $0.0000214</div>
                        <div style={{ ...badge, left: '8%', bottom: '7%', height: 26, padding: '0 10px', background: '#E2DFFE', font: '500 12px/16px var(--font-sans)', opacity: 0.75 }}><FileText size={12} />Published · Nov 14</div>
                    </>
                )}
                <SiteHeader account={account} padX={80} maxWidth={1520} />
                <div style={{ position: 'relative', zIndex: 2, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 56, padding: '0 24px 96px' }}>
                    <h1 className="lnd-fade" style={{ margin: 0, maxWidth: 980, textAlign: 'center', font: '400 var(--display-1-size)/var(--display-1-lh) var(--font-sans)', letterSpacing: 'var(--display-1-track)', textWrap: 'balance' }}>One sentence. Live crypto charts.</h1>
                    {prompt(hero, setHero, 'hero', heroBox)}
                </div>
            </section>

            <div className="lnd-fade" style={{ maxWidth: 1280, margin: '0 auto', padding: '128px 24px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 128 }}>
                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="For writers." line="Charts that stay live in whatever you publish with." />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 24 }}>
                        {WRITERS.map(c => (
                            <Card key={c.title} variant="interactive" padding={32}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minHeight: 236 }}>
                                    <div style={{ width: 52, height: 52, borderRadius: 9999, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><c.icon size={22} /></div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                        <span style={{ font: '400 36px/44px var(--font-sans)', letterSpacing: -0.5 }}>{c.title}</span>
                                        <span style={{ color: MUTED }}>{c.line}</span>
                                    </div>
                                    <div style={{ marginTop: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>{c.platforms.map(p => <Badge key={p} tone="neutral">{p}</Badge>)}</div>
                                </div>
                            </Card>
                        ))}
                    </div>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="For callers." line="Your call, on the record." />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 20 }}>
                        {CALLERS.map((c, i) => (
                            <div key={c.n} style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
                                <Card padding={32} style={{ flex: 1, height: '100%' }}>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                                        <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{c.n}</span>
                                        <span style={{ font: '400 36px/44px var(--font-sans)', letterSpacing: -0.5 }}>{c.title}</span>
                                        <span style={{ color: MUTED }}>{c.line}</span>
                                    </div>
                                </Card>
                                {i < CALLERS.length - 1 && <ArrowRight size={24} style={{ color: 'var(--accent-secondary)', flexShrink: 0 }} />}
                            </div>
                        ))}
                    </div>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="Share anywhere." line="One link. It unfurls wherever you post it." />
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                        {PLATFORMS.map(p => (
                            <span key={p.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, height: 64, padding: '0 28px', borderRadius: 9999, border: '1px solid var(--border-hairline)', background: '#FFFFFF', font: '400 22px/28px var(--font-sans)', letterSpacing: -0.2 }}>
                                <span style={{ color: 'var(--accent-secondary)', display: 'inline-flex' }}><p.icon size={20} /></span>{p.name}
                            </span>
                        ))}
                    </div>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="Any style you like." line="Same sentence, a different look. Pick one or describe your own." aside={
                        <div style={{ display: 'flex', gap: 8 }}>
                            <Button variant="secondary" size="sm" iconOnly icon={ArrowLeft} aria-label="Scroll left" onClick={() => scroll(-1)} />
                            <Button variant="secondary" size="sm" iconOnly icon={ArrowRight} aria-label="Scroll right" onClick={() => scroll(1)} />
                        </div>
                    } />
                    <div ref={gallery} style={{ display: 'flex', gap: 20, overflowX: 'auto', paddingBottom: 12, scrollSnapType: 'x mandatory', scrollbarWidth: 'thin' }}>
                        {STYLES.map(g => (
                            <div key={g.name} style={{ flex: '0 0 340px', height: 300, boxSizing: 'border-box', scrollSnapAlign: 'start', borderRadius: 24, padding: 24, display: 'flex', flexDirection: 'column', gap: 12, background: g.bg, color: g.ink, border: `1px solid ${g.border}` }}>
                                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                                    <span style={{ font: '500 14px/20px var(--font-sans)' }}>{g.pair}</span>
                                    <span style={{ font: `400 ${g.big ?? '36px'}/1 var(--font-sans)`, letterSpacing: -1 }}>{g.change}</span>
                                </div>
                                <div style={{ flex: 1, display: 'flex', alignItems: 'center' }}><LineChart series={g.series} variant={g.variant} width={292} height={150} /></div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', font: '400 12px/16px var(--font-mono)', opacity: 0.8 }}><span>{g.name}</span><span>Data by CoinGecko</span></div>
                            </div>
                        ))}
                    </div>
                </section>

                <section style={{ borderRadius: 24, background: 'var(--bg-tint)', padding: '128px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 48 }}>
                    <h2 style={{ ...h2, textAlign: 'center', textWrap: 'balance' }}>Your chart is one sentence away.</h2>
                    {prompt(close, setClose, 'close', closeBox)}
                </section>
            </div>
            <footer style={{ textAlign: 'center', padding: '0 24px 48px', font: '400 12px/16px var(--font-mono)', color: 'var(--text-tertiary)' }}>Prices by CoinGecko</footer>
        </div>
    );
}
