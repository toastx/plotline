"use client";

import { useState } from 'react';
import type { ChartData, ChartSpec, Variant } from '@plotline/types';
import DirectionChart from '@/components/charts/DirectionChart';
import { CARD, EMBED } from '@/lib/charts/directions';

const ACCENTS = ['#C2410C', '#2F5BEA', '#7C3AED', '#0F8A6A'];

const VARIANTS: { id: Variant; name: string; accent: string; blurb: string }[] = [
    { id: 'hairline', name: 'Hairline', accent: '#F59E0B', blurb: 'The area under the line is 1px vertical strokes, one per point, fading down. Comparison series are dashed lines.' },
    { id: 'heat', name: 'Heat line', accent: '#4ADE80', blurb: 'Line colour has meaning: green above the called/published price, amber to red below, with a hard stop at the dashed reference line.' },
    { id: 'report', name: 'Mono report', accent: '#2DD4BF', blurb: 'Momentum-coloured curve over a dashed box grid, with numbered events keyed into a side panel table.' },
];

/** Dev gallery: every variant, dark + light embed and the dark X card, all drawn from the same live spec + data. */
export default function DirectionsGallery({ spec, data }: { spec: ChartSpec; data: ChartData }) {
    const [accent, setAccent] = useState<string | null>(null);
    const hover = data.series[0].candles[Math.floor(data.series[0].candles.length * 0.6)][0];

    return (
        <main className="min-h-screen bg-[#E9E7E2] p-14 text-[#1E1F23] flex flex-col gap-8">
            <header className="flex flex-col gap-2 max-w-[900px]">
                <h1 className="text-4xl font-semibold tracking-tight">Chart variants</h1>
                <p className="text-base leading-relaxed text-[#3A3833]">
                    Live data from the <code>demo</code> chart. Each variant shows a dark embed with hover, a light embed and the dark X card.
                </p>
                <div className="flex items-center gap-2 mt-2 text-sm text-[#5A564F]">
                    Accent
                    <button onClick={() => setAccent(null)} className={`px-2 h-7 rounded border text-xs ${accent === null ? 'border-[#17181C] bg-white' : 'border-[#D2CFC8]'}`}>Default</button>
                    {ACCENTS.map(c => (
                        <button key={c} onClick={() => setAccent(c)} aria-label={`Accent ${c}`}
                            className={`size-7 rounded border-2 ${accent === c ? 'border-[#17181C]' : 'border-transparent'}`} style={{ background: c }} />
                    ))}
                </div>
            </header>

            <div className="flex flex-wrap gap-14 items-start">
                {VARIANTS.map(v => {
                    const themed = (mode: 'dark' | 'light'): ChartSpec => ({ ...spec, variant: v.id, theme: { mode, accent: accent ?? v.accent } });
                    return (
                        <section key={v.id} className="w-[820px] max-w-full flex flex-col gap-4">
                            <span className="text-[22px] font-semibold">{v.name}</span>
                            <p className="text-sm leading-normal text-[#3A3833]">{v.blurb}</p>
                            <DirectionChart spec={themed('dark')} data={data} size={{ ...EMBED, wordmark: true, id: `${v.id}1` }} interactive defaultHover={hover} />
                            <DirectionChart spec={themed('light')} data={data} size={{ ...EMBED, wordmark: true, id: `${v.id}2` }} interactive defaultHover={hover} />
                            <DirectionChart spec={themed('dark')} data={data} size={{ ...CARD, wordmark: true, id: `${v.id}3` }} />
                        </section>
                    );
                })}
            </div>
        </main>
    );
}
