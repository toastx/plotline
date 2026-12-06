"use client";

import { useEffect, useRef, useState } from 'react';
import type { FlipFrom } from '@/components/builder/Builder';
import ShareSheet, { type Shared } from '@/components/builder/ShareSheet';
import { ArrowRight, FileText, MapPin, TrendingUp } from 'lucide-react';
import { Button, Card } from '@/components/ui/core';
import { LineChart, walk } from '@/components/ui/LineChart';
import { PromptInput } from '@/components/ui/forms';
import SiteHeader from '@/components/site/SiteHeader';
import { useAccount } from '@/lib/account';
import HeroBackground from './HeroBackground';

// Each must chart cleanly in the live app
const GHOSTS = [
    'BONK vs WIF since October, mark the Coinbase listing',
    'SOL vs ETH over the last 6 months',
    'Gold (PAXG) vs BTC over the last 2 years',
];
const TICKERS = ['BONK', 'WIF', 'SOL', 'ETH', 'PAXG', 'BTC'];
const MUTED = '#4B4284';

const AUDIENCES = [
    { icon: FileText, title: 'Writers & analysts', line: 'Drop sharp, up-to-date charts into your newsletter or research piece without fighting CSS or pasting blurry PNGs.' },
    { icon: TrendingUp, title: 'Traders & commentators', line: 'Post your thesis on X or Discord with a verifiable timestamp. The chart updates itself and proves your point over time.' },
];

// A static example for the sections' visuals
const EXAMPLE = {
    sentence: 'BONK vs WIF since October, mark the Coinbase listing',
    series: [{ name: 'BONK', values: walk(7, 60, 227, 30), color: '#758BFD' }, { name: 'WIF', values: walk(12, 60, 38, 24), color: '#AEB8FE' }],
};
const SHARED_AT = Date.UTC(2026, 11, 5) / 1000;
const SHARED_EXAMPLE: Shared = { id: 'example', url: 'https://plotline.app/c/example', anchor_price: 0.0000214, title: 'BONK vs WIF', remembered: true };

const h2 = { margin: 0, font: '400 var(--display-2-size)/var(--display-2-lh) var(--font-sans)', letterSpacing: 'var(--display-2-track)' } as const;
const sub = { margin: 0, font: '400 20px/30px var(--font-sans)', color: MUTED } as const;

function SectionHead({ title, line }: { title: string; line: string }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 900 }}>
            <h2 style={h2}>{title}</h2>
            <p style={sub}>{line}</p>
        </div>
    );
}

const badge = { position: 'absolute', display: 'flex', alignItems: 'center', gap: 6, pointerEvents: 'none', borderRadius: 9999, color: '#3C315B' } as const;
const stamp = { ...badge, position: 'static', height: 32, padding: '0 14px', background: '#FFFFFF', border: '1px solid rgba(39,24,126,.12)' } as const;
const tile = { boxSizing: 'border-box', borderRadius: 24, padding: 24, display: 'flex', flexDirection: 'column', gap: 12, background: '#FFFFFF', color: '#27187E', border: '1px solid rgba(39,24,126,.12)' } as const;

/** A static example chart in the Heat look, for the section visuals. */
function ExampleChart({ width = 460 }: { width?: number }) {
    return (
        <div style={{ ...tile, width: '100%', maxWidth: width + 48 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ font: '500 14px/20px var(--font-sans)' }}>BONK vs WIF</span>
                <span style={{ font: '400 36px/1 var(--font-sans)', letterSpacing: -1 }}>+227%</span>
            </div>
            <LineChart series={EXAMPLE.series} variant="heat" width={width} height={180} />
            <div style={{ display: 'flex', justifyContent: 'space-between', font: '400 12px/16px var(--font-mono)', opacity: 0.8 }}><span>Heat</span><span>Data by CoinGecko</span></div>
        </div>
    );
}

/** The marketing home. Submitting a sentence hands it to the builder. */
export default function Landing({ onSubmit, leaving = false, entering = false, frozenTop = 0 }: {
    /** `from` is where the submitted prompt sat on screen, for the builder's glide. */
    onSubmit: (prompt: string, from: FlipFrom) => void;
    /** While the page is leaving, the submitted prompt hides (the builder's bar takes over). */
    leaving?: boolean;
    entering?: boolean;
    /** Scroll position to freeze the page at while leaving. */
    frozenTop?: number;
}) {
    const account = useAccount();
    const [ghost, setGhost] = useState(0);
    const [hero, setHero] = useState('');
    const [roomy, setRoomy] = useState(false);
    const heroBox = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const t = setInterval(() => setGhost(g => (g + 1) % GHOSTS.length), 3600);
        const size = () => setRoomy(window.innerWidth >= 1100 && window.innerHeight >= 720);
        size();
        window.addEventListener('resize', size);
        return () => { clearInterval(t); window.removeEventListener('resize', size); };
    }, []);
    const heroInput = () => heroBox.current?.querySelector('input');
    const submit = (v: string) => {
        const r = heroBox.current?.querySelector('form')?.getBoundingClientRect();
        onSubmit(v, r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: 720, height: 56 });
    };
    // Back to the hero input: scroll up and focus it
    const startCharting = () => {
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
        heroInput()?.focus({ preventScroll: true });
    };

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
                <div style={{ position: 'relative', zIndex: 2, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 40, padding: '0 24px 96px' }}>
                    <div className="lnd-fade" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24 }}>
                        <h1 style={{ margin: 0, maxWidth: 1080, textAlign: 'center', font: '400 var(--display-1-size)/var(--display-1-lh) var(--font-sans)', letterSpacing: 'var(--display-1-track)', textWrap: 'balance' }}>Type what you want to show. Get a live chart.</h1>
                        <p style={{ ...sub, maxWidth: 720, textAlign: 'center', textWrap: 'balance' }}>Turn a plain sentence into a shareable chart for any crypto token, from majors to memecoins, plus tokenized gold. Free to use, no account required.</p>
                    </div>
                    <div ref={heroBox} style={{ width: 'min(640px, 100%)', zoom: 1.25, visibility: leaving ? 'hidden' : undefined }}>
                        <PromptInput value={hero} onChange={setHero} onSubmit={submit} tickers={TICKERS} placeholder={GHOSTS[ghost]} />
                    </div>
                    <div className="lnd-fade" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
                        <Button onClick={() => (hero.trim() ? submit(hero) : heroInput()?.focus())}>Generate a chart</Button>
                        <span style={{ font: '400 12px/16px var(--font-mono)', color: MUTED }}>Crypto and tokenized gold · Data by CoinGecko</span>
                    </div>
                </div>
            </section>

            <div className="lnd-fade" style={{ maxWidth: 1280, margin: '0 auto', padding: '128px 24px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 128 }}>
                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="Stop screenshotting your trading terminal." line="Trading platforms are built for execution, not storytelling. They’re cluttered with indicators nobody asked for and look awful in a post. Describe what you want (tokens, timeframes and key events) and Plotline builds a clean chart in seconds." />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
                        <div inert style={{ flex: '1 1 420px', minWidth: 0 }}><PromptInput value={EXAMPLE.sentence} onChange={() => undefined} tickers={TICKERS} /></div>
                        <ArrowRight size={24} style={{ color: 'var(--accent-secondary)', flexShrink: 0 }} />
                        <ExampleChart />
                    </div>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="Every chart remembers when you shared it." line="Static screenshots age poorly and are easy to fake. By default, Plotline locks in the price at the moment you share. When someone opens your chart days or months later, they see what happened since, alongside where you called it. No edits, no cropped timelines, no arguments." />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 32, flexWrap: 'wrap' }}>
                        <ExampleChart />
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
                            <div style={{ ...stamp, font: '400 12px/16px var(--font-mono)' }}>Shared at $0.0000214 · Dec 5</div>
                            <div style={{ ...stamp, font: '500 13px/16px var(--font-sans)', color: 'var(--positive)' }}><TrendingUp size={14} />+227% since shared</div>
                        </div>
                    </div>
                    <p style={{ ...sub, fontSize: 16, lineHeight: '24px', fontStyle: 'italic' }}>Writing general commentary? Toggle price-locking off before you share.</p>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <SectionHead title="One chart. The right format for every platform." line="Every publishing tool handles embeds differently: what works on a blog breaks in an email inbox. Pick where you’re posting (X, Substack, beehiiv, Ghost, Discord or Notion) and Plotline hands you the format that renders cleanly there: an interactive embed, a live link or a high-res image." />
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '64px 24px', borderRadius: 24, background: 'var(--bg-tint)' }}>
                        <ShareSheet inline shared={SHARED_EXAMPLE} at={SHARED_AT} price={SHARED_EXAMPLE.anchor_price ?? 0} busy={false} signedIn onCreate={() => undefined} onClose={() => undefined}
                            preview={<div style={{ ...tile, height: '100%', borderRadius: 0, border: 0, justifyContent: 'center' }}><LineChart series={EXAMPLE.series} variant="heat" width={420} height={150} /></div>} />
                    </div>
                </section>

                <section style={{ display: 'flex', flexDirection: 'column', gap: 48 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 24 }}>
                        {AUDIENCES.map(c => (
                            <Card key={c.title} padding={32}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minHeight: 200 }}>
                                    <div style={{ width: 52, height: 52, borderRadius: 9999, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><c.icon size={22} /></div>
                                    <span style={{ font: '400 36px/44px var(--font-sans)', letterSpacing: -0.5 }}>{c.title}</span>
                                    <span style={{ color: MUTED }}>{c.line}</span>
                                </div>
                            </Card>
                        ))}
                    </div>
                </section>

                <section style={{ borderRadius: 24, background: 'var(--bg-tint)', padding: '128px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24, textAlign: 'center' }}>
                    <h2 style={{ ...h2, textWrap: 'balance' }}>Make your next chart in ten seconds.</h2>
                    <p style={sub}>Free to use. No credit card, no bloat.</p>
                    <Button onClick={startCharting}>Start charting</Button>
                </section>
            </div>
            <footer style={{ textAlign: 'center', padding: '0 24px 48px', font: '400 12px/16px var(--font-mono)', color: 'var(--text-tertiary)' }}>Prices by CoinGecko</footer>
        </div>
    );
}
