"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Builder, { type FlipFrom } from '@/components/builder/Builder';
import Landing from './Landing';

type Phase = 'home' | 'leaving' | 'builder' | 'returning';
// Timings follow the design tokens (--dur-glide / --dur-xfade), so they also follow reduced motion and any override
const tokenMs = (name: string, fallback: number) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
const leaveMs = () => tokenMs('--dur-glide', 520) + 120; // the prompt has landed and the landing has faded
const returnMs = () => tokenMs('--dur-xfade', 320) + 40;

/**
 * `/`: the landing page until a sentence is submitted, then the builder (same route).
 * Going in, the prompt glides up into the builder's bar while the page recedes; going back crossfades.
 */
export default function HomeShell() {
    const [phase, setPhase] = useState<Phase>('home');
    const [prompt, setPrompt] = useState<string | null>(null);
    const [flip, setFlip] = useState<FlipFrom | undefined>();
    const [from, setFrom] = useState<'hero' | 'close' | null>(null);
    const [sy, setSy] = useState(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const pushed = useRef(false);
    const phaseRef = useRef<Phase>('home');
    useEffect(() => { phaseRef.current = phase; }, [phase]);

    const settle = (next: Phase, ms: number, then?: () => void) => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { setPhase(next); then?.(); }, ms);
    };
    const toTop = () => requestAnimationFrame(() => window.scrollTo(0, 0));

    const go = (p: string, rect: FlipFrom, which: 'hero' | 'close') => {
        setSy(window.scrollY);
        setFlip(rect);
        setFrom(which);
        setPrompt(p);
        setPhase('leaving');
        history.pushState({ plotline: 'builder' }, '');
        pushed.current = true;
        settle('builder', leaveMs());
        toTop();
    };
    const back = useCallback(() => {
        if (phaseRef.current !== 'builder') return;
        pushed.current = false;
        setSy(window.scrollY);
        setPhase('returning');
        settle('home', returnMs(), () => { setPrompt(null); setFlip(undefined); setFrom(null); });
        toTop();
    }, []);
    const home = () => { if (pushed.current) { pushed.current = false; history.back(); } else back(); };

    useEffect(() => {
        // `?q=` (Remix this) or the prompt saved before an OAuth round trip goes straight to the builder
        const params = new URLSearchParams(location.search);
        const resumed = sessionStorage.getItem('plotline:resume');
        sessionStorage.removeItem('plotline:resume');
        const q = params.get('q') ?? (resumed ? sessionStorage.getItem('plotline:prompt') : null);
        if (q?.trim()) { setPrompt(q.trim()); setPhase('builder'); }
        const pop = () => back();
        window.addEventListener('popstate', pop);
        return () => { window.removeEventListener('popstate', pop); clearTimeout(timer.current); };
    }, [back]);

    return (
        <>
            {prompt !== null && (
                <div className={phase === 'returning' ? 'shell-layer' : undefined} data-out={phase === 'returning' || undefined} style={phase === 'returning' ? { top: -sy } : undefined}>
                    <Builder initialPrompt={prompt} flipFrom={flip} onHome={home} />
                </div>
            )}
            {phase !== 'builder' && <Landing onSubmit={go} leaving={phase === 'leaving' ? from : null} entering={phase === 'returning'} frozenTop={sy} />}
        </>
    );
}
