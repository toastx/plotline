"use client";

import { MapPin, Quote, Repeat2, Sparkles } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import PlotlineChart from '@/components/charts/PlotlineChart';
import { Button } from '@/components/ui/core';
import { fmtDay, fmtPct, fmtPrice } from '@/lib/charts/model';

const WORD = { called: 'Shared', published: 'Published' } as const;

/** The public `/c/[id]` page: the live chart under a big title, the stamp and the "since" badge, and ways in for readers. */
export default function SharePageView({ id, spec, data, wordmark }: { id: string; spec: ChartSpec; data: ChartData; wordmark: boolean }) {
    const a = data.anchor, since = a ? data.stats.since_anchor_pct : null;
    return (
        <div data-theme={spec.theme.mode} style={{ minHeight: '100vh', background: 'var(--bg-canvas)', color: 'var(--text-primary)', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', maxWidth: 1440, boxSizing: 'border-box', padding: '20px 80px' }}>
                <a className="ui-wordmark" href="/">plotline</a>
                <Button href="/" size="sm" icon={Sparkles}>Make your own</Button>
            </header>
            <main style={{ width: 1280, maxWidth: '100%', boxSizing: 'border-box', padding: '12px 24px 80px', display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div style={{ background: 'var(--surface-1)', border: '1px solid var(--border-hairline)', borderRadius: 24, padding: '32px 8px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '0 24px' }}>
                        <h1 style={{ margin: 0, font: '400 var(--display-3-size)/var(--display-3-lh) var(--font-sans)', letterSpacing: 'var(--display-3-track)', overflowWrap: 'anywhere' }}>{spec.title}</h1>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                            {a && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 32, padding: '0 14px', borderRadius: 9999, background: 'var(--accent-highlight)', color: 'var(--on-accent-highlight)', font: '500 14px/20px var(--font-sans)' }}>
                                    <MapPin size={14} />{WORD[a.kind]} at {fmtPrice(a.price)} · {fmtDay(a.t)}
                                </span>
                            )}
                            {since !== null && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 32, padding: '0 14px', borderRadius: 9999, background: since >= 0 ? 'var(--positive)' : 'var(--negative)', color: 'var(--bg-canvas)', font: '500 14px/20px var(--font-sans)' }}>
                                    <span style={{ width: 6, height: 6, borderRadius: 9999, background: 'currentColor' }} />{fmtPct(since)} since {a ? WORD[a.kind].toLowerCase() : ''}
                                </span>
                            )}
                            <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>live</span>
                        </div>
                    </div>
                    <PlotlineChart spec={spec} data={data} chartId={id} wordmark={wordmark} showTitle={false} transparent plotHeight={330} />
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
