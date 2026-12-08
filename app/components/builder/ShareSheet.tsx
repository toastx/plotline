"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { Code, FileText, Image as ImageIcon, Link as LinkIcon, Lock, MapPin, Send, X } from 'lucide-react';
import type { CreateChartResponse } from '@plotline/types';
import { Button } from '@/components/ui/core';
import { Toggle } from '@/components/ui/forms';
import { ShareRow } from '@/components/ui/share';
import { Toast } from '@/components/ui/overlays';
import { XLogo } from '@/components/ui/icons';
import { fmtDay, fmtPrice } from '@/lib/charts/model';

export type Shared = CreateChartResponse & { title: string; remembered: boolean; at?: number };

const scrim = { position: 'fixed', inset: 0, zIndex: 40, background: 'var(--overlay-scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 } as const;
const sheet = { width: 520, maxWidth: '100%', maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box', background: 'var(--surface-3)', color: 'var(--text-primary)', borderRadius: 'var(--radius-lg)', padding: 24, display: 'flex', flexDirection: 'column', gap: 16, animation: 'pl-enter var(--dur-enter) var(--ease-enter)' } as const;

/**
 * The Share sheet. Step 1 asks whether to remember today's price (on by default) and creates the link;
 * step 2 shows the live link and every way to share it. `inline` renders step 2 as a static, inert panel
 * (no scrim, close button or actions), for showing the sheet on a page.
 */
export default function ShareSheet({ shared, price, prices = [], busy, error, signedIn, onCreate, onClose, inline = false, at, preview }: {
    /** Set once the chart exists. */
    shared: Shared | null;
    /** Latest price of the first series, shown in the "will be remembered" stamp. */
    price: number;
    /** Latest price of every series, for an A vs B chart: the stamp then names each one. */
    prices?: { label: string; price: number }[];
    busy: boolean;
    error?: string | null;
    signedIn: boolean;
    onCreate: (remember: boolean) => void;
    onClose: () => void;
    inline?: boolean;
    /** The share time in epoch seconds (defaults to now); fixed for the static panel so it renders the same everywhere. */
    at?: number;
    /** Replaces the card image, for the static panel where no chart has been rendered. */
    preview?: ReactNode;
}) {
    const [remember, setRemember] = useState(true);
    const [done, setDone] = useState<string | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    useEffect(() => {
        if (inline) return;
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', esc);
        return () => document.removeEventListener('keydown', esc);
    }, [inline, onClose]);
    const say = (key: string, msg: string) => {
        setDone(key);
        setToast(msg);
        setTimeout(() => { setDone(null); setToast(null); }, 1800);
    };
    const copy = async (key: string, text: string, msg: string) => {
        try { await navigator.clipboard.writeText(text); } catch { return; }
        say(key, msg);
    };
    const now = shared?.at ?? at ?? Date.now() / 1000;
    // "Shared at $x", or for several series "Shared at BONK $x · WIF $y"; the first price may be the server-locked one
    const stamp = (first: number) => prices.length > 1
        ? prices.map((p, i) => <span key={p.label}>{i > 0 && ' · '}<span style={{ color: 'var(--text-tertiary)' }}>{p.label} </span>{fmtPrice(i === 0 ? first : p.price)}</span>)
        : fmtPrice(first);

    if (!shared) {
        return (
            <div style={scrim} onMouseDown={e => e.target === e.currentTarget && onClose()}>
                <div role="dialog" aria-label="Share" style={sheet}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ font: '400 28px/36px var(--font-sans)', letterSpacing: -0.4 }}>Share this chart</span>
                        <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close" onClick={onClose} />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, padding: 16, borderRadius: 16, background: 'var(--surface-2)' }}>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span style={{ font: '500 16px/24px var(--font-sans)' }}>Remember today&rsquo;s price</span>
                            <span style={{ font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>
                                {remember ? 'Your chart will show how the price moves from the moment you share.' : 'Your chart will show the price only, nothing locked in.'}
                            </span>
                        </div>
                        <Toggle checked={remember} onChange={setRemember} label="Remember today's price" />
                    </div>
                    {remember && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-secondary)', font: '400 14px/20px var(--font-sans)' }}>
                            <MapPin size={15} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                            <span>
                                Shared at <strong style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{stamp(price)}</strong>
                                <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}> · {fmtDay(now)} · locked on server</span>
                            </span>
                        </div>
                    )}
                    {error && <p role="alert" style={{ margin: 0, font: '400 14px/20px var(--font-sans)', color: 'var(--negative)' }}>{error}</p>}
                    <Button fullWidth icon={LinkIcon} disabled={busy} onClick={() => onCreate(remember)}>{busy ? 'Creating' : signedIn ? 'Get link' : 'Sign in to share'}</Button>
                </div>
            </div>
        );
    }

    const { id, url: link, title } = shared;
    const origin = new URL(link).origin;
    const png = `${origin}/api/render/${id}?size=card`;
    const post = `https://x.com/intent/post?text=${encodeURIComponent(title)}&url=${encodeURIComponent(link)}`;
    const dialog = (
        <div role="dialog" aria-label="Share" style={inline ? { ...sheet, maxHeight: 'none', animation: 'none' } : sheet}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
                    {shared.remembered && shared.anchor_price !== null ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span style={{ font: '400 26px/34px var(--font-sans)', letterSpacing: -0.4 }}>
                                Shared at {stamp(shared.anchor_price)}
                            </span>
                            <span className="ui-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-tertiary)', flexWrap: 'wrap' }}>
                                <MapPin size={13} />{title} · {fmtDay(now)} · <Lock size={12} />Locked on server
                            </span>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ font: '400 28px/36px var(--font-sans)', letterSpacing: -0.4 }}>Your chart is live.</span>
                            <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{link.replace(/^https?:\/\//, '')}</span>
                        </div>
                    )}
                </div>
                {!inline && <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close" onClick={onClose} />}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ aspectRatio: '1200 / 630', borderRadius: 16, overflow: 'hidden', border: '1px solid var(--border-hairline)', background: 'var(--surface-2)' }}>
                    {preview ?? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={png} alt="Share card preview" style={{ width: '100%', height: '100%', display: 'block' }} />
                    )}
                </div>
                <div className="ui-mono" style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-tertiary)' }}><span>X card · 1200 × 630</span><span>Unfurls as {origin.replace(/^https?:\/\//, '')}</span></div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', margin: '0 -6px' }}>
                <ShareRow icon={XLogo} format="Post on X" platforms="Opens X with the card attached" action="Post" actionIcon={Send} href={post} />
                <ShareRow icon={LinkIcon} format="Link" platforms="X, Discord, Telegram, Farcaster" done={done === 'link'} onAction={() => copy('link', link, 'Link copied.')} />
                <ShareRow icon={ImageIcon} format="Image" platforms="Substack, Medium, any editor" action="Download" href={png} />
                <ShareRow icon={FileText} format="Markdown" platforms="GitHub, Obsidian, docs" done={done === 'md'} onAction={() => copy('md', `[![${title.replace(/[[\]]/g, '')}](${png})](${link})`, 'Markdown copied.')} />
                <ShareRow icon={Code} format="Embed" platforms="Ghost, beehiiv, WordPress, Notion" done={done === 'embed'} onAction={() => copy('embed', `<iframe src="${origin}/e/${id}" width="100%" height="420" style="border:0" loading="lazy"></iframe>`, 'Embed copied.')} />
            </div>
        </div>
    );
    if (inline) return <div inert>{dialog}</div>;
    return (
        <div style={scrim} onMouseDown={e => e.target === e.currentTarget && onClose()}>
            {dialog}
            {toast && <div style={{ position: 'fixed', left: 0, right: 0, bottom: 24, display: 'flex', justifyContent: 'center' }}><Toast>{toast}</Toast></div>}
        </div>
    );
}
