"use client";

import { useRef } from 'react';
import type { FlipFrom } from '@/components/builder/Builder';
import SiteHeader from '@/components/site/SiteHeader';
import { Chip } from '@/components/ui/core';
import { PromptInput } from '@/components/ui/forms';
import { useAccount } from '@/lib/account';
import DotField, { NEW_CHAT_FIELD } from './DotField';

const SUGGESTIONS = ['SOL', 'TSLAx', 'BONK vs WIF', 'SOL vs ETH vs BTC'];

/** `/` for a signed-in user: an empty prompt, like a new chat. Submitting hands the sentence to the builder. */
export default function NewChat({ value, onChange, onSubmit, leaving, entering, signingIn }: {
    value: string;
    onChange: (v: string) => void;
    /** `from` is where the submitted prompt sat on screen, for the builder's glide. */
    onSubmit: (prompt: string, from: FlipFrom) => void;
    leaving: boolean;
    entering: boolean;
    /** The session is still loading after an OAuth return: a heading and a pulse in place of the prompt. */
    signingIn: boolean;
}) {
    const account = useAccount();
    const form = useRef<HTMLFormElement>(null);
    return (
        <div className="lnd" data-leaving={leaving || undefined} data-entering={entering || undefined}
            style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', background: 'var(--bg-tint)', ...(leaving && { position: 'fixed', inset: 0, zIndex: 20 }) }}>
            <DotField field={NEW_CHAT_FIELD} className="h3-field" />
            <SiteHeader account={account} />
            <main className="lnd-fade" style={{ position: 'relative', zIndex: 2, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 28, padding: '0 24px 80px' }}>
                <h1 style={{ margin: 0, textAlign: 'center', font: '400 48px/54px var(--font-sans)', letterSpacing: -1 }}>{signingIn ? 'Signing you in…' : 'What do you want to chart today?'}</h1>
                {signingIn ? <span role="status" aria-label="Signing in" className="bld-bone" style={{ width: 120, height: 8 }} /> : <>
                <div style={{ width: 720, maxWidth: '100%', visibility: leaving ? 'hidden' : undefined }}>
                    <PromptInput formRef={form} value={value} onChange={onChange} onSubmit={v => form.current && onSubmit(v, form.current.getBoundingClientRect())} placeholder="Describe a chart" autoFocus />
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: -12 }}>
                    {SUGGESTIONS.map(s => <Chip key={s} label={s} onClick={() => { onChange(s); form.current?.querySelector('input')?.focus(); }} />)}
                </div>
                </>}
            </main>
        </div>
    );
}
