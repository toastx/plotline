"use client";

import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, FileText, Image as ImageIcon, Link as LinkIcon, Lock, MapPin, Share2, X } from 'lucide-react';
import type { CreateChartResponse } from '@plotline/types';
import { Button } from '@/components/ui/core';
import { Toast } from '@/components/ui/overlays';
import { fmtDay, fmtPrice } from '@/lib/charts/model';
import { readShareAppCounts, recordShareApp, splitShareApps, type ShareApp, type ShareAppCounts, type ShareContext } from '@/lib/share-apps';
import ThesisPanel from './ThesisPanel';

export type Shared = CreateChartResponse & { title: string; remembered: boolean; at?: number };
type CopyKind = 'link' | 'image' | 'markdown';

const scrim = { position: 'fixed', inset: 0, zIndex: 40, background: 'var(--overlay-scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'clamp(12px, 3vw, 24px)' } as const;
const sheet = { width: 'min(520px, 100%)', maxHeight: '100%', overflow: 'auto', boxSizing: 'border-box', background: 'var(--surface-3)', color: 'var(--text-primary)', borderRadius: 'var(--radius-lg)', padding: 24, display: 'flex', flexDirection: 'column', gap: 18, animation: 'pl-enter var(--dur-enter) var(--ease-enter)' } as const;

function AppTileIcon({ app }: { app: ShareApp }) {
    if (!app.iconSlug) return <span style={{ font: '500 20px/1 var(--font-sans)', color: '#27187E' }}>b</span>;
    // eslint-disable-next-line @next/next/no-img-element -- tiny remote SVG matching home/sections.tsx
    return <img src={`https://cdn.simpleicons.org/${app.iconSlug}/27187E`} alt="" width={24} height={24} />;
}

/** Single-popup YouTube-style Share sheet with home-style platform icons, per-user frequent apps, and independent copy for link, image, and markdown. */
export default function ShareSheet({ shared, title: fallbackTitle = '', prices = [], busy, error, userId = 'anon', onCreate, onClose, inline = false, at, thesis, onThesisChange }: {
    shared: Shared | null;
    title?: string;
    price?: number;
    prices?: { label: string; price: number }[];
    busy: boolean;
    error?: string | null;
    userId?: string;
    signedIn?: boolean;
    onCreate?: (remember: boolean) => void;
    onClose: () => void;
    inline?: boolean;
    at?: number;
    preview?: ReactNode;
    thesis?: string;
    onThesisChange?: (v: string) => void;
}) {
    const [counts, setCounts] = useState<ShareAppCounts>(() => readShareAppCounts(userId));
    const [done, setDone] = useState<CopyKind | null>(null);
    const [toast, setToast] = useState<string | null>(null);

    useEffect(() => { setCounts(readShareAppCounts(userId)); }, [userId]);

    useEffect(() => {
        if (inline) return;
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', esc);
        return () => document.removeEventListener('keydown', esc);
    }, [inline, onClose]);

    const say = (msg: string, kind?: CopyKind) => {
        if (kind) setDone(kind);
        setToast(msg);
        setTimeout(() => { setDone(null); setToast(null); }, 1800);
    };

    const copyText = async (text: string, msg: string, kind?: CopyKind) => {
        try { await navigator.clipboard.writeText(text); } catch { return; }
        say(msg, kind);
    };

    const ctx: ShareContext | null = shared ? (() => {
        const origin = new URL(shared.url).origin;
        return {
            link: shared.url,
            png: `${origin}/api/render/${shared.id}?size=card`,
            title: shared.title || fallbackTitle,
        };
    })() : null;

    const copyImage = async () => {
        if (!ctx) return;
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
            try {
                const res = await fetch(ctx.png);
                if (res.ok) {
                    const blob = await res.blob();
                    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
                    say('Image copied', 'image');
                    return;
                }
            } catch { /* fall back to copying image URL */ }
        }
        await copyText(ctx.png, 'Image URL copied', 'image');
    };

    const shareVia = (app: ShareApp) => {
        if (!ctx) return;
        setCounts(recordShareApp(userId, app.id));
        if (app.target.kind === 'copy') {
            void copyText(app.target.buildText(ctx), `Copied for ${app.label}`);
            return;
        }
        window.open(app.target.buildUrl(ctx), '_blank', 'noopener,noreferrer');
    };

    const { frequent, rest } = splitShareApps(counts);
    const now = shared?.at ?? at ?? Date.now() / 1000;
    const stamp = (first: number) => prices.length > 1
        ? prices.map((p, i) => <span key={p.label}>{i > 0 && ' · '}<span style={{ color: 'var(--text-tertiary)' }}>{p.label} </span>{fmtPrice(i === 0 ? first : p.price)}</span>)
        : fmtPrice(first);

    const renderApps = (label: string, apps: ShareApp[]) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{label}</span>
            <div className="ui-share-apps">
                {apps.map(app => (
                    <button key={app.id} type="button" className="ui-share-app" disabled={!shared} onClick={() => shareVia(app)}>
                        <span className="ui-share-tile">
                            <AppTileIcon app={app} />
                        </span>
                        <span className="ui-share-applabel">{app.label}</span>
                    </button>
                ))}
            </div>
        </div>
    );

    const dialog = (
        <div role="dialog" aria-label="Share" style={inline ? { ...sheet, maxHeight: 'none', animation: 'none' } : sheet}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 20px/28px var(--font-sans)', letterSpacing: -0.3 }}>
                        <Share2 size={18} />Share
                    </span>
                    {shared?.remembered && shared.anchor_price !== null && (
                        <span className="ui-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-tertiary)', flexWrap: 'wrap' }}>
                            <MapPin size={12} />Shared at {stamp(shared.anchor_price)} · {fmtDay(now)} · <Lock size={11} />Locked
                        </span>
                    )}
                </div>
                {!inline && <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close" onClick={onClose} />}
            </div>

            {error && <p role="alert" style={{ margin: 0, font: '400 14px/20px var(--font-sans)', color: 'var(--negative)' }}>{error}</p>}

            {!shared && onCreate ? (
                <>
                    {fallbackTitle && (
                        <div style={{ padding: '8px 14px', borderRadius: 9999, border: '1px solid var(--border-hairline)', font: '400 13px/18px var(--font-sans)', color: 'var(--text-secondary)' }}>
                            Title: {fallbackTitle}
                        </div>
                    )}
                    {onThesisChange && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <span style={{ font: '500 13px/18px var(--font-sans)', color: 'var(--text-secondary)' }}>Thesis (optional)</span>
                            <ThesisPanel value={thesis ?? ''} onChange={onThesisChange} />
                        </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        <Button variant="primary" size="sm" icon={LinkIcon} disabled={busy} onClick={() => onCreate(true)}>
                            {busy ? 'Creating link…' : 'Create link'}
                        </Button>
                    </div>
                </>
            ) : (
                <>
                    {frequent.length > 0 && renderApps('Frequently shared', frequent)}
                    {renderApps(frequent.length > 0 ? 'More apps' : 'Share to', rest)}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div className="ui-share-linkbar">
                            <span className="ui-share-url">{shared ? shared.url.replace(/^https?:\/\//, '') : busy ? 'Creating link…' : 'Link unavailable'}</span>
                            <Button variant="primary" size="sm" icon={done === 'link' ? Check : Copy} disabled={!ctx} onClick={() => ctx && void copyText(ctx.link, 'Link copied', 'link')}>
                                {done === 'link' ? 'Copied' : 'Copy link'}
                            </Button>
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <Button variant="secondary" size="sm" fullWidth style={{ flex: 1 }} icon={done === 'image' ? Check : ImageIcon} disabled={!ctx} onClick={() => void copyImage()}>
                                {done === 'image' ? 'Image copied' : 'Copy image'}
                            </Button>
                            <Button variant="secondary" size="sm" fullWidth style={{ flex: 1 }} icon={done === 'markdown' ? Check : FileText} disabled={!ctx}
                                onClick={() => ctx && void copyText(`[![${ctx.title.replace(/[[\]]/g, '')}](${ctx.png})](${ctx.link})`, 'Markdown copied', 'markdown')}>
                                {done === 'markdown' ? 'Markdown copied' : 'Copy markdown'}
                            </Button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );

    if (inline) return dialog;
    return (
        <div style={scrim} onMouseDown={e => e.target === e.currentTarget && onClose()}>
            {dialog}
            {toast && <div style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 50 }}><Toast>{toast}</Toast></div>}
        </div>
    );
}
