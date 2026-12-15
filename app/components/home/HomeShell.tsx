"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import Builder, { type FlipFrom } from '@/components/builder/Builder';
import { Badge } from '@/components/ui/core';
import { useAuth } from '@/lib/auth';
import DotField, { NEW_CHAT_FIELD } from './DotField';
import Landing from './Landing';
import NewChat from './NewChat';

type Phase = 'home' | 'leaving' | 'builder' | 'returning';
/** What the OAuth callback told the server: `/?signin=1` on success, `/?auth_error=…` on failure. */
export type SignInReturn = { kind: 'none' } | { kind: 'returned' } | { kind: 'failed'; message: string };
// Timings follow the design tokens (--dur-glide / --dur-xfade), so they also follow reduced motion and any override
const tokenMs = (name: string, fallback: number) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
const leaveMs = () => tokenMs('--dur-glide', 520) + 120; // the prompt has landed and the landing has faded
const returnMs = () => tokenMs('--dur-xfade', 320) + 40;

/**
 * `/`: the landing page (or, signed in, an empty new-chat prompt) until a sentence is submitted, then the builder (same route).
 * Going in, the prompt glides up into the builder's bar while the page recedes; going back crossfades.
 */
export default function HomeShell({ signIn }: { signIn: SignInReturn }) {
    const [phase, setPhase] = useState<Phase>('home');
    const [prompt, setPrompt] = useState<string | null>(null);
    const auth = useAuth();
    const [draft, setDraft] = useState(''); // the new-chat input
    const [flip, setFlip] = useState<FlipFrom | undefined>();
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

    const go = (p: string, rect: FlipFrom) => {
        setSy(window.scrollY);
        setFlip(rect);
        setPrompt(p);
        setDraft('');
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
        settle('home', returnMs(), () => { setPrompt(null); setFlip(undefined); });
        toTop();
    }, []);
    const home = () => { if (pushed.current) { pushed.current = false; history.back(); } else back(); };

    useEffect(() => {
        // `?q=` (Remix this) goes straight to the builder; the prompt saved before an OAuth round trip only refills the new-chat input
        const params = new URLSearchParams(location.search);
        const q = params.get('q');
        if (q?.trim()) { setPrompt(q.trim()); setPhase('builder'); }
        else if (signIn.kind === 'returned') setDraft(sessionStorage.getItem('plotline:prompt') ?? '');
        const pop = () => back();
        window.addEventListener('popstate', pop);
        return () => { window.removeEventListener('popstate', pop); clearTimeout(timer.current); };
    }, [back, signIn.kind]);
    // The callback's marker has done its job once the session is known
    useEffect(() => {
        if (signIn.kind !== 'none' && auth.status !== 'loading') history.replaceState(history.state, '', location.pathname);
    }, [signIn.kind, auth.status]);

    const signingIn = signIn.kind === 'returned' && auth.status === 'loading';

    return (
        <>
            {prompt !== null && (
                <div className={phase === 'returning' ? 'shell-layer' : undefined} data-out={phase === 'returning' || undefined} style={phase === 'returning' ? { top: -sy } : undefined}>
                    {/* Quiet fixed backdrop; the builder page's own fill (--bg-tint) is cleared so it shows through */}
                    <div aria-hidden="true" style={{ position: 'fixed', inset: 0, background: 'var(--bg-tint)', pointerEvents: 'none' }}>
                        <div style={{ position: 'absolute', inset: 0, opacity: 0.4 }}><DotField field={NEW_CHAT_FIELD} className="h3-field" still /></div>
                    </div>
                    <div style={{ position: 'relative', '--bg-tint': 'transparent' } as CSSProperties}>
                        <Builder initialPrompt={prompt} flipFrom={flip} onHome={home} />
                    </div>
                </div>
            )}
            {phase !== 'builder' && (auth.status === 'in' || signingIn
                ? <NewChat value={draft} onChange={setDraft} onSubmit={go} leaving={phase === 'leaving'} entering={phase === 'returning'} signingIn={signingIn} />
                : <>
                    {signIn.kind === 'failed' && (
                        <div role="alert" style={{ position: 'fixed', top: 76, left: 0, right: 0, zIndex: 30, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
                            <Badge tone="negative">{signIn.message}</Badge>
                        </div>
                    )}
                    <Landing onSubmit={go} leaving={phase === 'leaving'} entering={phase === 'returning'} frozenTop={sy} />
                </>)}
        </>
    );
}
