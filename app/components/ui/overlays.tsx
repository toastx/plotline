"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Check, Mail, Search, Wallet, X } from 'lucide-react';
import { XLogo } from './icons';
import { Button, TokenLogo, type IconType } from './core';
import './ui.css';

/** Surface-3 container for chip menus, sheets and sign-in. */
export function Popover({ width = 320, title, onClose, children, padding = 16, style, label }: { width?: number | string; title?: string; onClose?: () => void; children: ReactNode; padding?: number; style?: CSSProperties; label?: string }) {
    return (
        <div role="dialog" aria-label={label ?? title} className="ui-popover" style={{ width, padding, ...style }}>
            {title && (
                <div className="ui-popover-title">
                    <span>{title}</span>
                    {onClose && <button type="button" aria-label="Close" className="ui-iconbtn" onClick={onClose}><X size={18} /></button>}
                </div>
            )}
            {children}
        </div>
    );
}

/** Closes `onClose` on outside pointer-down or Escape while `active`. */
export function useDismiss<T extends HTMLElement>(active: boolean, onClose: () => void) {
    const ref = useRef<T>(null);
    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; });
    useEffect(() => {
        if (!active) return;
        const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
    }, [active]);
    return ref;
}

export function Toast({ icon: Icon = Check, children, action, onAction }: { icon?: IconType; children: ReactNode; action?: string; onAction?: () => void }) {
    return (
        <div role="status" className="ui-toast">
            <Icon size={18} />
            <span>{children}</span>
            {action && <button type="button" onClick={onAction}>{action}</button>}
        </div>
    );
}

export type TokenOption = { key: string; symbol: string; name: string; mint?: string; logo?: string; badge?: string };
const trunc = (a?: string) => (a && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** Search field + result rows. The caller owns the query and the results (they come from the API). */
export function TokenSearch({ query, onQuery, tokens, selected, max = 3, onSelect, status }: {
    query: string;
    onQuery: (q: string) => void;
    tokens: TokenOption[];
    selected: string[];
    max?: number;
    onSelect: (t: TokenOption) => void;
    /** Text under the list: searching, no match or an error. */
    status?: string;
}) {
    return (
        <div role="dialog" aria-label="Search tokens" className="ui-popover ui-token-search">
            <div className="ui-token-q">
                <Search size={16} style={{ color: 'var(--text-tertiary)' }} />
                <input autoFocus value={query} onChange={e => onQuery(e.target.value)} placeholder="Ticker, name or mint" aria-label="Search tokens" />
                <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{selected.length}/{max}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 280, overflowY: 'auto' }}>
                {tokens.map(t => (
                    <button key={t.key} type="button" className="ui-token-row" onClick={() => onSelect(t)}>
                        <TokenLogo symbol={t.symbol} src={t.logo} size={20} />
                        <span style={{ font: '500 14px/20px var(--font-sans)', minWidth: 48 }}>{t.symbol}</span>
                        <span style={{ flex: 1, minWidth: 0, font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                        <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{t.badge ?? trunc(t.mint)}</span>
                        {selected.includes(t.key) && <Check size={16} style={{ color: 'var(--accent-ink)' }} />}
                    </button>
                ))}
                {status && <div style={{ padding: '16px 12px', font: '400 14px/20px var(--font-sans)', color: 'var(--text-tertiary)' }}>{status}</div>}
            </div>
        </div>
    );
}

/** Sign-in options. The chosen method is reported to the caller. */
export function SignInPopover({ onSelect, busy, error, unavailable }: { onSelect: (m: 'x' | 'google' | 'wallet') => void; busy?: string | null; error?: string | null; unavailable?: boolean }) {
    return (
        <div role="dialog" aria-label="Sign in" className="ui-popover" style={{ width: 'min(340px, calc(100vw - 32px))', padding: 24, gap: 8 }}>
            <span style={{ font: '500 20px/28px var(--font-sans)', letterSpacing: '-0.2px' }}>Sign in to share</span>
            <span style={{ font: '400 14px/20px var(--font-sans)', color: 'var(--text-secondary)', marginBottom: 12 }}>Your chart is ready. Pick a way in.</span>
            {unavailable ? (
                <p style={{ margin: 0, font: '400 13px/18px var(--font-sans)', color: 'var(--negative)' }}>Sign-in isn&rsquo;t set up on this server yet.</p>
            ) : (
                <>
                    <Button variant="ink" fullWidth icon={XLogo} disabled={!!busy} onClick={() => onSelect('x')}>Continue with X</Button>
                    <Button variant="secondary" fullWidth icon={Mail} disabled={!!busy} onClick={() => onSelect('google')}>Continue with Google</Button>
                    <Button variant="secondary" fullWidth icon={Wallet} disabled={!!busy} onClick={() => onSelect('wallet')}>{busy === 'wallet' ? 'Check your wallet' : 'Connect Solana wallet'}</Button>
                </>
            )}
            {error && <p role="alert" style={{ margin: '4px 0 0', font: '400 13px/18px var(--font-sans)', color: 'var(--negative)' }}>{error}</p>}
        </div>
    );
}
