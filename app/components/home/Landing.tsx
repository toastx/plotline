"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import type { FlipFrom } from '@/components/builder/Builder';
import CoingeckoCredit from '@/components/charts/CoingeckoCredit';
import SiteHeader from '@/components/site/SiteHeader';
import { Badge } from '@/components/ui/core';
import { PromptInput } from '@/components/ui/forms';
import { useAccount } from '@/lib/account';
import { DemoChart, type DatasetKey } from './DemoChart';
import DotField, { CLOSE_FIELD, HERO_FIELD } from './DotField';
import { clamp01, prefersReducedMotion, useReveal, useScrollFrame, useSmoothWheel } from './fx';
import { Assets, Embeds, Gallery, Platforms, Receipts } from './sections';
import './landing.css';

type Demo = { text: string; dataset: DatasetKey; shared?: string; url: string };
const DEMOS: readonly Demo[] = [
    { text: 'BONK vs WIF since Oct 3, mark the Coinbase listing', dataset: 'bonk-wif', url: 'plotline.app/c/bonk-vs-wif' },
    { text: 'POPCAT last 90 days, mark where I called it', dataset: 'popcat', shared: 'Called · Sep 9', url: 'plotline.app/c/popcat-call' },
    { text: 'BONK vs SOL, last 3 months', dataset: 'bonk-sol', url: 'plotline.app/c/bonk-vs-sol' },
];
const TICKERS = ['BONK', 'WIF', 'SOL', 'JUP', 'JTO', 'POPCAT'];

const FOOTER_LINKS: ReadonlyArray<readonly [title: string, links: ReadonlyArray<readonly [label: string, href: string]>]> = [
    ['Product', [['Make a chart', '#top'], ['Assets', '#assets'], ['Receipts', '#receipts'], ['Embeds', '#export'], ['Styles', '#gallery']]],
    ['Resources', [['Docs', '#'], ['Embed API', '#'], ['Changelog', '#'], ['Status', '#']]],
    ['Community', [['X', '#'], ['Discord', '#'], ['Telegram', '#'], ['Contact', '#']]],
];

/** Staggers the page-load entrance: `i` is the element's place in the sequence. */
const intro = (i: number, style?: CSSProperties) => ({ 'data-intro': '', style: { '--i': i, ...style } as CSSProperties });

/**
 * Types each demo sentence into the prompt, shows its chart once the sentence is complete, erases it and moves on.
 * With reduced motion, or once `active` is false, the first sentence just sits there.
 */
function useTypingDemo(active: boolean) {
    const [s, setS] = useState({ demo: 0, len: 0, erasing: false, shown: 0 });
    useEffect(() => {
        if (!active) return;
        if (prefersReducedMotion()) {
            const all = DEMOS[0].text.length;
            setS(p => (p.len === all ? p : { ...p, len: all }));
            return;
        }
        const full = DEMOS[s.demo].text.length;
        let next: (() => void) | undefined, wait = 0;
        if (s.erasing) {
            wait = s.len ? 16 : 350;
            next = () => setS(p => (p.len ? { ...p, len: Math.max(0, p.len - 3) } : { ...p, demo: (p.demo + 1) % DEMOS.length, erasing: false }));
        } else if (s.len < full) {
            wait = s.len ? 32 + Math.random() * 48 : 900;
            next = () => setS(p => ({ ...p, len: p.len + 1 }));
        } else {
            wait = 5200;
            next = () => setS(p => ({ ...p, erasing: true }));
            if (s.shown !== s.demo) setS(p => ({ ...p, shown: p.demo }));
        }
        const t = setTimeout(next, wait);
        return () => clearTimeout(t);
    }, [active, s]);
    return { text: DEMOS[s.demo].text.slice(0, s.len), shown: DEMOS[s.shown] };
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
    const root = useRef<HTMLDivElement>(null);
    const promptForm = useRef<HTMLFormElement>(null);
    const card = useRef<HTMLDivElement>(null);
    const chart = useRef<HTMLDivElement>(null);
    const word = useRef<HTMLDivElement>(null);
    const [mine, setMine] = useState<string | null>(null); // what the visitor typed; null while the demo types for them
    const demo = useTypingDemo(mine === null);
    const live = !leaving;

    useReveal(root);
    useSmoothWheel(live);
    useScrollFrame(() => {
        if (prefersReducedMotion()) return;
        if (card.current) {
            const p = clamp01((innerHeight - card.current.getBoundingClientRect().top) / (innerHeight * 0.75));
            card.current.style.transform = `rotateX(${((1 - p) * 16).toFixed(2)}deg) scale(${(0.94 + 0.06 * p).toFixed(4)})`;
        }
        if (word.current) {
            const r = word.current.parentElement?.getBoundingClientRect();
            const e = 1 - (1 - clamp01(r ? (innerHeight - r.top) / r.height : 1)) ** 3;
            word.current.style.transform = `translateY(${((1 - e) * 55).toFixed(1)}%)`;
            word.current.style.opacity = (0.35 + 0.65 * e).toFixed(3);
        }
    }, live);

    // Each new demo chart wipes in from the left
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        if (!prefersReducedMotion()) chart.current?.animate([{ clipPath: 'inset(0 100% 0 0)', opacity: 0.4 }, { clipPath: 'inset(0 0% 0 0)', opacity: 1 }], { duration: 1300, easing: 'cubic-bezier(0.2,0,0,1)' });
    }, [demo.shown]);

    const submit = (v: string) => {
        const r = promptForm.current?.getBoundingClientRect();
        onSubmit(v, r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: 720, height: 56 });
    };
    // Back to the hero input: scroll up and focus it
    const startCharting = (e: ReactMouseEvent) => {
        e.preventDefault();
        scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        promptForm.current?.querySelector('input')?.focus({ preventScroll: true });
    };

    return (
        <div ref={root} id="top" className="lnd h3" data-leaving={leaving || undefined} data-entering={entering || undefined}
            style={leaving ? { position: 'fixed', left: 0, right: 0, top: -frozenTop, zIndex: 20 } : undefined}>
            <section className="h3-hero">
                <DotField field={HERO_FIELD} className="h3-field" />
                <SiteHeader account={account} center={(
                    <nav className="h3-nav">
                        <a href="#assets">Assets</a>
                        <a href="#receipts">Receipts</a>
                        <a href="#gallery">Styles</a>
                    </nav>
                )} />
                <div className="h3-hero-body">
                    <div className="lnd-fade h3-stack" style={{ alignItems: 'center', gap: 0 }}>
                        <a {...intro(1)} href="#assets" className="h3-chip">
                            Now charting tokenised stocks, ETFs, commodities and forex
                            <span><ArrowRight size={12} /></span>
                        </a>
                        <h1 className="h3-h1">
                            <span {...intro(2)}>One sentence.</span>
                            <span {...intro(3)}>Charts worth sharing.</span>
                        </h1>
                        <p {...intro(4)} className="h3-sub">Chart crypto, tokenised stocks, ETFs, commodities and forex.</p>
                    </div>
                    <div {...intro(5, { visibility: leaving ? 'hidden' : undefined })} className="h3-prompt">
                        <PromptInput formRef={promptForm} value={mine ?? demo.text} onChange={setMine} onSubmit={submit} tickers={TICKERS} placeholder="Describe a chart" />
                    </div>
                    <div {...intro(6)} className="lnd-fade h3-stage">
                        <div ref={card} className="h3-browser">
                            <div className="h3-browser-bar">
                                <span className="h3-mono">{demo.shown.url}</span>
                                <span className="h3-livetag"><i className="h3-live" />Live</span>
                            </div>
                            <div ref={chart} style={{ padding: '12px 16px 8px' }}>
                                <DemoChart dataset={demo.shown.dataset} shared={demo.shown.shared} plotHeight={340} />
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <Assets />
            <div className="h3-page">
                <Receipts />
                <Embeds />
                <Platforms />
                <Gallery />
            </div>

            <section className="h3-page" style={{ paddingTop: 160 }}>
                <div data-reveal="" data-enter="cta" className="h3-cta">
                    <DotField field={CLOSE_FIELD} className="h3-field h3-field-cta" />
                    <div className="h3-cta-body">
                        <div className="h3-stack" style={{ maxWidth: 640 }}>
                            <span className="h3-mono" style={{ color: '#AEB8FE' }}>Free to start · No wallet needed</span>
                            <h2 className="h3-h2">Your chart is one sentence away.</h2>
                        </div>
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                            <a href="#top" className="h3-cta-btn" data-solid onClick={startCharting}>Make a chart<ArrowRight size={16} /></a>
                            <a href="#gallery" className="h3-cta-btn">Browse styles</a>
                        </div>
                    </div>
                </div>
            </section>

            <footer className="h3-footer">
                <div className="h3-page h3-footer-cols">
                    <div className="h3-stack" style={{ flex: '2 1 280px', minWidth: 0, gap: 16 }}>
                        <span className="ui-wordmark">plotline</span>
                        <p className="h3-footer-blurb">Live charts from one sentence, with the receipt built in.</p>
                    </div>
                    {FOOTER_LINKS.map(([title, links]) => (
                        <div key={title} className="h3-stack h3-links">
                            <span className="h3-mono">{title}</span>
                            {links.map(([label, href]) => <a key={label} href={href} onClick={href === '#top' ? startCharting : undefined}>{label}</a>)}
                        </div>
                    ))}
                </div>
                <div className="h3-page" style={{ paddingTop: 56 }}>
                    <div className="h3-legal">
                        <p style={{ margin: 0, maxWidth: 640 }}>Charts are for information only and are not financial advice. Prices can be delayed.</p>
                        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
                            <Badge tone="neutral"><CoingeckoCredit mode="light" target="_blank" /></Badge>
                            <span>© 2026 Plotline</span>
                            <a href="#">Terms</a>
                            <a href="#">Privacy</a>
                        </div>
                    </div>
                </div>
                <div aria-hidden="true" className="h3-word"><div ref={word}>plotline</div></div>
            </footer>
        </div>
    );
}
