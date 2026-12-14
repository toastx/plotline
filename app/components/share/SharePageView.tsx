"use client";

import { BadgeCheck, MapPin, Quote, Repeat2, Sparkles } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import MultiLayerCanvas from '@/components/dashboard/MultiLayerCanvas';
import { Button } from '@/components/ui/core';
import { fmtDay, fmtPct, fmtPrice } from '@/lib/charts/model';

const WORD = { called: 'Shared', published: 'Published' } as const;

/** The public `/c/[id]` page: the same card the builder shows (its own title, readouts and footer) under the stamp and the "since" badge, and ways in for readers. */
export default function SharePageView({ id, spec, data, wordmark, verified }: { id: string; spec: ChartSpec; data: ChartData; wordmark: boolean; verified: boolean }) {
    const a = data.anchor, since = a ? data.stats.since_anchor_pct : null;
    return (
        <div data-theme={spec.theme.mode} style={{ minHeight: '100vh', background: 'var(--bg-canvas)', color: 'var(--text-primary)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', maxWidth: 1440, boxSizing: 'border-box', padding: '20px 80px' }}>
                <a className="ui-wordmark" href="/">plotline</a>
                <Button href="/" size="sm" icon={Sparkles}>Make your own</Button>
            </header>
            <main style={{ width: 1280, maxWidth: '100%', boxSizing: 'border-box', padding: '12px 24px 80px', display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', font: '400 15px/22px var(--font-sans)', color: 'var(--text-secondary)' }}>
                            {a && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <MapPin size={14} style={{ color: 'var(--text-tertiary)' }} />
                                    {WORD[a.kind]} at <strong style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{fmtPrice(a.price)}</strong> · {fmtDay(a.t)}
                                </span>
                            )}
                            {since !== null && (
                                <span style={{ fontWeight: 500, color: since >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                                    {fmtPct(since)} since {a ? WORD[a.kind].toLowerCase() : ''}
                                </span>
                            )}
                            {verified && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <BadgeCheck size={14} style={{ color: 'var(--positive)' }} />
                                    Verified wallet owner
                                </span>
                            )}
                            <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>live</span>
                        </div>
                    </div>
                    <MultiLayerCanvas spec={spec} data={data} chartId={id} wordmark={wordmark} creditTarget="_blank" />
                </div>
                {spec.prompt && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, padding: '12px 12px 12px 28px', borderRadius: 9999, background: 'var(--surface-2)', flexWrap: 'wrap' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                            <Quote size={18} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                            <span style={{ font: '400 18px/26px var(--font-sans)', overflowWrap: 'anywhere' }}>{spec.prompt}</span>
                        </span>
                        <Button href={`/?q=${encodeURIComponent(spec.prompt)}`} variant="secondary" size="sm" icon={Repeat2}>Remix this</Button>
                    </div>
                )}
            </main>
        </div>
    );
}
