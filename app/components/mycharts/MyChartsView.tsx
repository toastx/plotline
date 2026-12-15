"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { ChartListItem } from '@plotline/types';
import ShareSheet, { type Shared } from '@/components/builder/ShareSheet';
import SiteHeader from '@/components/site/SiteHeader';
import { Button } from '@/components/ui/core';
import { SignInPopover } from '@/components/ui/overlays';
import { ThumbnailCard } from '@/components/ui/share';
import { useAccount, useSignIn } from '@/lib/account';
import { LOGIN_CONFIGURED } from '@/lib/auth';
import DotField, { NEW_CHAT_FIELD } from '@/components/home/DotField';
import { fmtPrice } from '@/lib/charts/model';
import { ApiFailure, isAbort, listCharts } from '@/lib/client-api';
import '@/components/home/landing.css';

/** `/charts`: the signed-in user's charts, newest first, 20 at a time. Hover a card to re-share it. */
export default function MyChartsView() {
    const account = useAccount();
    const { auth, me } = account;
    const signIn = useSignIn();
    const [items, setItems] = useState<ChartListItem[]>([]);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [reshare, setReshare] = useState<Shared | null>(null);

    const load = useCallback((from: string | null, signal?: AbortSignal) => {
        setLoading(true);
        setError(null);
        listCharts(from, signal)
            .then(r => { setItems(prev => (from ? [...prev, ...r.charts] : r.charts)); setCursor(r.next_cursor); setLoaded(true); setLoading(false); })
            .catch(e => { if (isAbort(e)) return; setError(e instanceof ApiFailure ? e.message : 'Could not load your charts.'); setLoading(false); });
    }, []);
    useEffect(() => {
        if (auth.status !== 'in') return;
        const ac = new AbortController();
        load(null, ac.signal);
        return () => ac.abort();
    }, [auth.status, load]);

    const openShare = (c: ChartListItem) => {
        const url = new URL(`/c/${c.id}`, location.origin).href;
        const initialAt = Date.parse(c.anchor_at ?? c.created_at) / 1000;
        setReshare({
            id: c.id,
            url,
            anchor_price: c.anchor_price ?? null,
            title: c.title,
            remembered: c.anchor_price !== undefined && c.anchor_price !== null,
            at: Number.isFinite(initialAt) ? initialAt : undefined,
        });
        // If the list response omitted anchor metadata, fetch the saved chart's locked price & date read-only
        if (c.anchor_price === undefined) {
            fetch(`/api/charts/${encodeURIComponent(c.id)}`)
                .then(r => (r.ok ? r.json() as Promise<{ anchor_price: number | null; anchor_at: string; title: string }> : null))
                .then(d => {
                    if (!d) return;
                    const at = Date.parse(d.anchor_at) / 1000;
                    setReshare(prev => (prev && prev.id === c.id ? {
                        ...prev,
                        title: d.title || prev.title,
                        anchor_price: d.anchor_price,
                        remembered: d.anchor_price !== null,
                        at: Number.isFinite(at) ? at : prev.at,
                    } : prev));
                })
                .catch(() => undefined);
        }
    };

    return (
        <div style={{ position: 'relative', minHeight: '100vh', background: 'var(--bg-tint)', color: 'var(--text-primary)' }}>
            <div aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100vh', opacity: 0.5, pointerEvents: 'none' }}>
                <DotField field={NEW_CHAT_FIELD} className="h3-field" />
            </div>
            <SiteHeader account={account} padX={80} maxWidth={1520} showUsage={false} />
            <main style={{ position: 'relative', zIndex: 2, width: 1280, maxWidth: '100%', boxSizing: 'border-box', margin: '0 auto', padding: '48px 24px 96px', display: 'flex', flexDirection: 'column', gap: 48 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap' }}>
                    <h1 style={{ margin: 0, font: '400 var(--display-2-size)/var(--display-2-lh) var(--font-sans)', letterSpacing: 'var(--display-2-track)' }}>My charts</h1>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 10 }}>
                        <Button href="/" size="sm" icon={Plus}>New chart</Button>
                    </div>
                </div>

                {auth.status === 'out' ? (
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                        <SignInPopover onSelect={signIn.choose} busy={signIn.busy} error={signIn.error} unavailable={!LOGIN_CONFIGURED} />
                    </div>
                ) : (
                    <>
                        {error && <div role="alert" className="bld-banner">{error} <Button size="sm" variant="secondary" style={{ marginLeft: 12 }} onClick={() => load(null)}>Retry</Button></div>}
                        {loaded && items.length === 0 && !error && (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, padding: '64px 0' }}>
                                <span style={{ font: '400 var(--lead-size)/var(--lead-lh) var(--font-sans)', letterSpacing: 'var(--lead-track)' }}>No charts yet.</span>
                                <span style={{ color: 'var(--text-secondary)' }}>Make one in a sentence and it shows up here.</span>
                                <Button href="/" icon={Plus}>New chart</Button>
                            </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '48px 24px' }}>
                            {items.map(c => (
                                <ThumbnailCard key={c.id} title={c.title}
                                    date={c.anchor_price != null ? `${c.created_at.slice(0, 10)} · Shared at ${fmtPrice(c.anchor_price)}` : c.created_at.slice(0, 10)}
                                    href={`/c/${c.id}`} ratio="1200 / 630" onReshare={() => openShare(c)}
                                    // eslint-disable-next-line @next/next/no-img-element
                                    preview={<img src={`/api/render/${encodeURIComponent(c.id)}?size=card`} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />} />
                            ))}
                        </div>
                        {(cursor || (loading && !loaded)) && (
                            <div style={{ display: 'flex', justifyContent: 'center' }}>
                                <Button variant="secondary" disabled={loading} onClick={() => cursor && load(cursor)}>{loading ? 'Loading' : 'Load more'}</Button>
                            </div>
                        )}
                    </>
                )}
            </main>
            {reshare && <ShareSheet shared={reshare} busy={false} userId={me?.id ?? (auth.status === 'in' ? auth.label : 'anon')} onClose={() => setReshare(null)} />}
        </div>
    );
}
