"use client";

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Check, RotateCw } from 'lucide-react';
import CoingeckoCredit from '@/components/charts/CoingeckoCredit';
import { Button } from '@/components/ui/core';

// The API is one request, so the steps advance on a timer until the answer lands; the last one waits for it
const AT = [450, 1300, 2600];
const FINISH_STEP_MS = 90; // once the answer is in, the remaining steps tick through quickly

function Pulse() { return <span style={{ width: 8, height: 8, borderRadius: 99, background: 'var(--accent-secondary)', animation: 'pl-pulse 1.2s ease-in-out infinite' }} />; }

/**
 * The chart card while the first answer is on its way: step strip over a shimmering ghost line.
 * `tokens` are guessed from the sentence while waiting and `found` are the names the API resolved; `done` ticks the rest of the steps.
 */
export function ChartSkeleton({ loading = true, done = false, complete = false, tokens = [], found = [], children }: {
    loading?: boolean;
    done?: boolean;
    /** Render with every step already finished (the fading overlay when the chart arrives). */
    complete?: boolean;
    tokens?: string[];
    found?: string[];
    children?: ReactNode;
}) {
    const [step, setStep] = useState(complete ? 4 : 0);
    const id = useId().replace(/:/g, '');
    useEffect(() => {
        if (complete) return;
        setStep(loading ? 0 : -1); // idle skeleton (error / empty state): nothing is in progress
        if (!loading) return;
        const timers = AT.map((ms, i) => setTimeout(() => setStep(i + 1), ms));
        return () => timers.forEach(clearTimeout);
    }, [loading, complete]);
    useEffect(() => {
        if (!done || complete) return;
        const t = setInterval(() => setStep(n => { if (n >= 4) { clearInterval(t); return n; } return n + 1; }), FINISH_STEP_MS);
        return () => clearInterval(t);
    }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
    const names = found.length ? found : tokens;
    const STEPS = ['Reading sentence', found.length ? `Found ${names.join(', ')}` : names.length ? `Finding ${names.join(', ')}` : 'Finding tokens', 'Fetching prices', 'Drawing'];
    const W = 1000, H = 430, ys = [0.1, 0.32, 0.55, 0.78, 0.96].map(f => f * (H - 28));
    const ghost = Array.from({ length: 41 }, (_, i) => `${i ? 'L' : 'M'}${(16 + (i / 40) * (W - 90)).toFixed(1)} ${(H * 0.62 - i * (H * 0.0085) + Math.sin(i * 1.7) * 16 + Math.sin(i * 0.6) * 24).toFixed(1)}`).join('');
    const dot = (state: 'done' | 'now' | 'todo') => (
        <span style={{ width: 20, height: 20, borderRadius: 9999, boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: state === 'done' ? 'var(--accent-fill)' : 'transparent', border: state === 'done' ? 0 : `1.5px solid ${state === 'now' ? 'var(--accent-secondary)' : 'var(--border-hairline)'}` }}>
            {state === 'done' ? <Check size={12} /> : state === 'now' ? <Pulse /> : null}
        </span>
    );
    return (
        <div className="pl-card bld-skel" style={{ position: 'absolute', inset: 0, background: 'var(--surface-1)', border: '1px solid var(--border-hairline)', borderRadius: 16, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', overflow: 'hidden' }} aria-busy={loading} aria-label="Drawing your chart">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="bld-skel-steps" style={{ display: 'flex', alignItems: 'center', gap: 12, height: 28, font: '500 14px/20px var(--font-sans)', flexWrap: 'wrap', overflow: 'hidden' }}>
                    {STEPS.map((label, i) => {
                        const state = i < step ? 'done' : i === step ? 'now' : 'todo';
                        return (
                            <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 12, color: state === 'todo' ? 'var(--text-tertiary)' : undefined }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{dot(state)}{label}</span>
                                {i < STEPS.length - 1 && <span className="bld-skel-join" style={{ width: 32, height: 1, background: i < step ? 'var(--accent-secondary)' : 'var(--border-hairline)' }} />}
                            </span>
                        );
                    })}
                    <span className="ui-mono bld-skel-count" style={{ marginLeft: 'auto', color: 'var(--text-tertiary)' }}>CoinGecko · {Math.max(1, Math.min(step + 1, 4))} of 4</span>
                </div>
                <div style={{ height: 2, borderRadius: 9999, background: 'var(--surface-2)', overflow: 'hidden' }}><div style={{ width: `${(Math.max(0, Math.min(step + 1, 4)) / STEPS.length) * 100}%`, height: '100%', background: 'var(--accent-secondary)', transition: 'width 600ms ease-out' }} /></div>
            </div>
            <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
                <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
                    <defs>
                        <linearGradient id={`shim${id}`} gradientUnits="userSpaceOnUse" x1={-300} y1={0} x2={0} y2={0}>
                            <stop offset="0" stopColor="#AEB8FE" stopOpacity="0" /><stop offset=".5" stopColor="#AEB8FE" stopOpacity=".9" /><stop offset="1" stopColor="#AEB8FE" stopOpacity="0" />
                            <animateTransform attributeName="gradientTransform" type="translate" from="0 0" to={`${W + 300} 0`} dur="1.6s" repeatCount="indefinite" />
                        </linearGradient>
                    </defs>
                    {ys.map((y, i) => <line key={i} x1={16} x2={W - 70} y1={y + 12} y2={y + 12} stroke="var(--chart-grid)" strokeDasharray="2 4" />)}
                    <path d={ghost} fill="none" stroke="var(--surface-2)" strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    {loading && <path d={ghost} fill="none" stroke={`url(#shim${id})`} strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
                </svg>
                <div style={{ position: 'absolute', right: 0, top: 12, bottom: 28, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    {ys.map((_, i) => <span key={i} style={{ width: 40, height: 10, borderRadius: 9999, background: 'var(--surface-2)' }} />)}
                </div>
                <div style={{ position: 'absolute', left: 16, right: 64, bottom: 4, display: 'flex', justifyContent: 'space-between' }}>
                    {[0, 1, 2, 3, 4, 5].map(i => <span key={i} style={{ width: 44, height: 10, borderRadius: 9999, background: 'var(--surface-2)' }} />)}
                </div>
                {children}
            </div>
            <CoingeckoCredit mode="light" />
        </div>
    );
}

/** Prices are unavailable: calm message over the (dimmed) last chart, with a self-retry countdown. */
export function UnavailableNotice({ retryIn, lastAt, onRetry }: { retryIn: number; lastAt?: string; onRetry: () => void }) {
    return (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5 }}>
            <div role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '16px 20px', maxWidth: 'calc(100% - 24px)', boxSizing: 'border-box', textAlign: 'center', borderRadius: 16, background: 'var(--surface-1)', border: '1px solid var(--border-hairline)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 12 }}>
                    <span style={{ font: '400 15px/20px var(--font-sans)' }}>Prices are unavailable right now</span>
                    <Button variant="secondary" size="sm" icon={RotateCw} onClick={onRetry}>Retry</Button>
                </div>
                <span className="ui-mono" style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-tertiary)' }}>
                    <Pulse />Retrying on its own in {retryIn}s{lastAt ? ` · showing last prices from ${lastAt} UTC` : ''}
                </span>
            </div>
        </div>
    );
}

/** Small floating card on the chart: wallet with no trades, etc. */
export function StageNote({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
    return (
        <div role="status" style={{ position: 'absolute', right: 'clamp(12px, 2vw, 24px)', bottom: 'clamp(40px, 9%, 62px)', zIndex: 5, width: 'min(340px, calc(100% - 24px))', boxSizing: 'border-box', background: 'var(--surface-1)', border: '1px solid var(--border-hairline)', borderRadius: 16, padding: '12px 12px 12px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ flex: 1, font: '400 13px/18px var(--font-sans)' }}>{children}</span>
            {action && <Button variant="secondary" size="sm" onClick={onAction}>{action}</Button>}
        </div>
    );
}

/** A real error (invalid spec, not signed in...) shown inside the card area, where the chart will be, so nothing moves. */
export function StageError({ title, message, onSignIn }: { title: string; message: string; onSignIn?: () => void }) {
    return (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5, padding: 'clamp(12px, 3vw, 24px)' }}>
            <div role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, maxWidth: 'min(460px, 100%)', textAlign: 'center', padding: '18px 24px', borderRadius: 16, background: 'var(--surface-1)', border: '1px solid var(--border-hairline)' }}>
                <span style={{ font: '500 16px/24px var(--font-sans)' }}>{title}</span>
                <span style={{ font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)' }}>{message}</span>
                {onSignIn && <Button size="sm" onClick={onSignIn}>Sign in</Button>}
            </div>
        </div>
    );
}
