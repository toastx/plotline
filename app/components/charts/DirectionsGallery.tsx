"use client";

import { useState } from 'react';
import type { ChartData, ChartSpec, Variant } from '@plotline/types';
import DirectionChart from '@/components/charts/DirectionChart';
import { CARD, EMBED } from '@/lib/charts/directions';
import { STYLES } from '@/lib/charts/styles';

const ACCENTS = ['#C2410C', '#2F5BEA', '#7C3AED', '#0F8A6A'];

const BLURBS: Record<Variant, string> = {
    hairline: 'The area under the line is 1px vertical strokes, one per point, fading down. Comparison series are dashed lines.',
    heat: 'Line colour has meaning: green above the shared/published price, amber to red below, with a hard stop at the dashed reference line.',
    report: 'Momentum-coloured curve over a dashed box grid, with numbered events keyed into a side panel table.',
    paper: 'Serif headline, one navy line on warm paper, the period after the anchor shaded. Annotations are italic text with hairline leaders.',
    candle: 'OHLC candles with a moving average, a volume pane, an OHLC readout and a last-price tag on the axis.',
    hatch: 'Black and grey only: solid, dashed and dotted lines, hatching after the anchor, numbered callouts footnoted under the plot.',
    margin: 'Two tones that stay apart in greyscale: the drawdown and the recovery shaded against their reference levels, explained in a margin column.',
    lime: 'Lime on black. The percentage is the picture; the chart is a full-bleed band along the bottom.',
    cobalt: 'Cobalt field, white line, tilted sticker labels for events.',
    yellow: 'Yellow field with a condensed headline and a black product card holding the prompt and its chart.',
    mint: 'Deep green and mint: the typed prompt, an arrow, then the result.',
    bubble: 'Flat primaries, halftone dots, thick outlines, speech bubbles pointing at the line and a starburst for the result.',
    strip: 'Three panels (before, the anchor, after) on one shared value scale, each with a caption and a sound effect.',
    rule: 'A headline leads; axis labels ride on full-width rules, the baseline is a heavy ink rule, events carry a two-line date caption.',
    block: 'A flat tint of the accent with black ink: one huge number, the price and a numbered event key beside a solid area chart.',
    split: 'The anchor splits the chart: history in grey, the period after it in the accent with a tinted band and the headline number.',
};

type Demo = { id: string; spec: ChartSpec; data: ChartData };

/** Dev gallery: every style, drawn live from the demo charts (a comparison and a wallet overlay) and as the PNG cards `/api/render` serves. */
export default function DirectionsGallery({ demos }: { demos: Demo[] }) {
    const [accent, setAccent] = useState<string | null>(null);
    const hoverOf = (d: ChartData) => d.series[0].candles[Math.floor(d.series[0].candles.length * 0.6)][0];

    return (
        <main className="min-h-screen bg-[#E9E7E2] p-14 text-[#1E1F23] flex flex-col gap-10">
            <header className="flex flex-col gap-2 max-w-[900px]">
                <h1 className="text-4xl font-semibold tracking-tight">Chart styles</h1>
                <p className="text-base leading-relaxed text-[#3A3833]">
                    Live data from the <code>demo</code> and <code>demo-wallet</code> charts. Each style shows embed (dark with hover, light) and card size, then the PNG
                    cards from <code>/api/render/&lt;id&gt;?style=&lt;name&gt;</code>. Styles with a fixed palette ignore the accent.
                </p>
                <div className="flex items-center gap-2 mt-2 text-sm text-[#5A564F]">
                    Accent
                    <button onClick={() => setAccent(null)} className={`px-2 h-7 rounded border text-xs ${accent === null ? 'border-[#17181C] bg-white' : 'border-[#D2CFC8]'}`}>Default</button>
                    {ACCENTS.map(c => (
                        <button key={c} onClick={() => setAccent(c)} aria-label={`Accent ${c}`}
                            className={`size-7 rounded border-2 ${accent === c ? 'border-[#17181C]' : 'border-transparent'}`} style={{ background: c }} />
                    ))}
                </div>
                <nav className="flex flex-wrap gap-3 text-sm">
                    {(Object.keys(STYLES) as Variant[]).map(v => <a key={v} href={`#${v}`} className="underline">{v}</a>)}
                </nav>
            </header>

            {(Object.keys(STYLES) as Variant[]).map(v => (
                <section key={v} id={v} className="flex flex-col gap-4 scroll-mt-6">
                    <span className="text-[22px] font-semibold">{v}</span>
                    <p className="text-sm leading-normal text-[#3A3833] max-w-[900px]">{BLURBS[v]}</p>
                    {demos.map(d => {
                        const themed = (mode: 'dark' | 'light'): ChartSpec => ({ ...d.spec, variant: v, theme: { ...d.spec.theme, mode, ...(accent && { accent }) } });
                        const hover = hoverOf(d.data), id = `${v}-${d.id}`;
                        return (
                            <div key={d.id} className="flex flex-wrap gap-6 items-start">
                                <div className="w-[640px] max-w-full flex flex-col gap-3">
                                    <DirectionChart spec={themed('dark')} data={d.data} size={{ ...EMBED, wordmark: true, id: `${id}-1` }} interactive defaultHover={hover} />
                                    <DirectionChart spec={themed('light')} data={d.data} size={{ ...EMBED, wordmark: true, id: `${id}-2` }} interactive defaultHover={hover} />
                                </div>
                                <div className="w-[640px] max-w-full flex flex-col gap-3">
                                    <DirectionChart spec={themed('dark')} data={d.data} size={{ ...CARD, wordmark: true, id: `${id}-3` }} />
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={`/api/render/${d.id}?size=card&style=${v}`} alt={`${v} card, ${d.id}`} width={640} loading="lazy" className="block" />
                                </div>
                                <div className="w-[300px] flex flex-col gap-3">
                                    <DirectionChart spec={themed('light')} data={d.data} size={{ W: 600, H: 600, k: 1, card: true, wordmark: true, id: `${id}-4` }} />
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={`/api/render/${d.id}?size=icon&style=${v}`} alt={`${v} icon, ${d.id}`} width={300} loading="lazy" className="block" />
                                </div>
                            </div>
                        );
                    })}
                </section>
            ))}
        </main>
    );
}
