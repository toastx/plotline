"use client";

import { useEffect, useRef, useState } from 'react';
import type { MeResponse } from '@plotline/types';
import { DEV_AUTH, LOGIN_CONFIGURED, signInWithProvider, signInWithSolana, signOut, type AuthState } from '@/lib/auth';

const BTN = 'flex w-full items-center justify-center rounded-xl border border-line bg-field px-4 py-2.5 text-sm font-medium hover:border-ink disabled:opacity-50';
const PILL = 'rounded-full border border-line px-3.5 py-1.5 text-xs font-medium';

/** Plan badge, today's usage, My charts and the account menu; or the Sign in popover when signed out. */
export default function AccountMenu({ auth, me, open, onOpen, onMyCharts }: {
    auth: AuthState;
    me: MeResponse | null;
    /** Popover state is owned by the page so a "Sign in required" error can open it. */
    open: boolean;
    onOpen: (v: boolean) => void;
    onMyCharts: () => void;
}) {
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const root = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) onOpen(false); };
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && onOpen(false);
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
    }, [open, onOpen]);
    useEffect(() => { if (auth.status === 'in') { onOpen(false); setBusy(null); } }, [auth.status, onOpen]);

    const go = async (name: string, fn: () => Promise<void>) => {
        setBusy(name);
        setError(null);
        try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(null); }
        // OAuth navigates away; the Solana path is released by the auth state change above
        if (name === 'solana') setBusy(null);
    };

    if (auth.status === 'in') {
        return (
            <div ref={root} className="relative flex items-center gap-2">
                {me && (
                    <>
                        <span className={`${PILL} ${me.plan === 'pro' ? 'bg-ink text-paper' : 'text-muted'}`}>{me.plan === 'pro' ? 'Pro' : 'Free'}</span>
                        {me.usage.limit !== null && <span className="font-mono text-xs text-muted" title="Charts created today">{me.usage.charts_today}/{me.usage.limit} today</span>}
                    </>
                )}
                <button type="button" onClick={onMyCharts} className={`${PILL} text-muted hover:text-ink`}>My charts</button>
                <button type="button" onClick={() => onOpen(!open)} className={`${PILL} max-w-40 truncate hover:border-ink`}>{auth.label}</button>
                {open && (
                    <div className="absolute right-0 top-full z-20 mt-2 w-48 rounded-2xl border border-line bg-panel p-2">
                        {DEV_AUTH ? <div className="px-3 py-2 text-xs text-muted">Dev auth is on (<code>Bearer dev</code>).</div>
                            : <button type="button" onClick={() => { onOpen(false); signOut(); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-field">Sign out</button>}
                    </div>
                )}
            </div>
        );
    }

    return (
        <div ref={root} className="relative">
            <button type="button" onClick={() => onOpen(!open)} className={`${PILL} bg-ink text-paper hover:opacity-85`}>Sign in</button>
            {open && (
                <div role="dialog" aria-label="Sign in" className="absolute right-0 top-full z-20 mt-2 flex w-72 flex-col gap-2 rounded-2xl border border-line bg-panel p-4">
                    <div className="text-sm font-medium">Sign in to create charts</div>
                    <p className="text-xs text-muted">Viewing and embedding a chart never needs an account.</p>
                    {LOGIN_CONFIGURED ? (
                        <>
                            <button type="button" className={BTN} disabled={!!busy} onClick={() => go('x', () => signInWithProvider('x'))}>Continue with X</button>
                            <button type="button" className={BTN} disabled={!!busy} onClick={() => go('google', () => signInWithProvider('google'))}>Continue with Google</button>
                            <button type="button" className={BTN} disabled={!!busy} onClick={() => go('solana', signInWithSolana)}>{busy === 'solana' ? 'Check your wallet' : 'Continue with Solana wallet'}</button>
                        </>
                    ) : <p className="rounded-xl border border-warn/40 px-3 py-2 text-xs text-warn">Login is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, or NEXT_PUBLIC_DEV_AUTH=1 for local dev.</p>}
                    {error && <p role="alert" className="text-xs text-bad">{error}</p>}
                </div>
            )}
        </div>
    );
}
