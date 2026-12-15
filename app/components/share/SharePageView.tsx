"use client";

import { useState } from 'react';
import { BadgeCheck, MapPin, Quote, Repeat2, Sparkles } from 'lucide-react';
import type { ChartData, ChartSpec } from '@plotline/types';
import MultiLayerCanvas from '@/components/dashboard/MultiLayerCanvas';
import { Badge, Button } from '@/components/ui/core';
import { fmtDay, fmtPct, fmtPrice } from '@/lib/charts/model';
import { Markdown } from '@/lib/markdown';
import './share-page.css';

const WORD = { called: 'Shared', published: 'Published' } as const;

/** The public `/c/[id]` page: the chart's own theme tokens (spec.theme) around the same card the builder shows, filling one screen, with ways in for readers. */
export default function SharePageView({ id, spec, data, wordmark, verified }: { id: string; spec: ChartSpec; data: ChartData; wordmark: boolean; verified: boolean }) {
    const a = data.anchor;
    const [focus, setFocus] = useState<number | null>(spec.series.length < 2 ? 0 : spec.view?.focus ?? null);   // as the chart opens
    const prices = a?.prices ?? [], pcts = data.stats.since_anchor_pcts;
    const price = focus === null ? null : prices[focus] ?? null, since = focus === null ? null : pcts[focus] ?? null;
    const all = spec.series.flatMap((s, i) => { const p = pcts[i]; return p == null ? [] : [{ label: s.label, p }]; });
    const word = a ? WORD[a.kind].toLowerCase() : '';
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
                            {WORD[a.kind]}{price !== null && <> at <strong>{fmtPrice(price)}</strong></>} · {fmtDay(a.t)}
                        </span>
                    )}
                    {focus === null
                        ? all.length > 0 && <span className="share-since">{all.map(c => <span key={c.label} style={{ color: c.p >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{c.label} {fmtPct(c.p)}</span>)} since {word}</span>
                        : since !== null && <Badge tone={since >= 0 ? 'positive' : 'negative'}>{fmtPct(since)} since {word}</Badge>}
                    {verified && <Badge tone="outline" icon={BadgeCheck}>Verified wallet owner</Badge>}
                    <span className="ui-mono share-live">live</span>
                </div>
                <div className="share-body">
                    <div className="share-stage">
                        <div className="bld-fit">
                            <MultiLayerCanvas spec={spec} data={data} chartId={id} wordmark={wordmark} creditTarget="_blank" maxWidth="none" onFocusChange={setFocus} />
                        </div>
                    </div>
                    {spec.aside && (
                        <section className="share-thesis" aria-label="Thesis">
                            <h2>Thesis</h2>
                            <Markdown source={spec.aside} />
                        </section>
                    )}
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
