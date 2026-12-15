"use client";

import { BadgeCheck, MapPin, Quote, Repeat2, Sparkles } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import MultiLayerCanvas from '@/components/dashboard/MultiLayerCanvas';
import { Badge, Button } from '@/components/ui/core';
import { fmtDay, fmtPct, fmtPrice } from '@/lib/charts/model';
import './share-page.css';

const WORD = { called: 'Shared', published: 'Published' } as const;

/** The public `/c/[id]` page: the chart's own theme tokens (spec.theme) around the same card the builder shows, filling one screen, with ways in for readers. */
export default function SharePageView({ id, spec, data, wordmark, verified }: { id: string; spec: ChartSpec; data: ChartData; wordmark: boolean; verified: boolean }) {
    const a = data.anchor, since = a ? data.stats.since_anchor_pct : null;
    return (
        <div className="share-page" data-theme={spec.theme.mode}>
            <header className="share-head">
                <a className="ui-wordmark" href="/">plotline</a>
                <Button href="/" size="sm" icon={Sparkles}>Make your own</Button>
            </header>
            <main className="share-main">
                <div className="share-stamp">
                    {a && (
                        <span className="share-at">
                            <MapPin size={14} />
                            {WORD[a.kind]} at <strong>{fmtPrice(a.price)}</strong> · {fmtDay(a.t)}
                        </span>
                    )}
                    {since !== null && <Badge tone={since >= 0 ? 'positive' : 'negative'}>{fmtPct(since)} since {a ? WORD[a.kind].toLowerCase() : ''}</Badge>}
                    {verified && <Badge tone="outline" icon={BadgeCheck}>Verified wallet owner</Badge>}
                    <span className="ui-mono share-live">live</span>
                </div>
                <div className="share-stage">
                    <div className="bld-fit">
                        <MultiLayerCanvas spec={spec} data={data} chartId={id} wordmark={wordmark} creditTarget="_blank" maxWidth="none" />
                    </div>
                </div>
                {spec.prompt && (
                    <div className="share-prompt">
                        <Quote size={18} />
                        <span>{spec.prompt}</span>
                        <Button href={`/?q=${encodeURIComponent(spec.prompt)}`} variant="secondary" size="sm" icon={Repeat2}>Remix this</Button>
                    </div>
                )}
            </main>
        </div>
    );
}
