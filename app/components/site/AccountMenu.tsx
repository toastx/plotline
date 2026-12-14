"use client";

import { useEffect, useState } from 'react';
import { LayoutGrid, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/core';
import { Popover, SignInPopover, useDismiss } from '@/components/ui/overlays';
import { UsageMeter } from '@/components/ui/share';
import type { Account } from '@/lib/account';
import { useSignIn } from '@/lib/account';
import { DEV_AUTH, LOGIN_CONFIGURED, signOut } from '@/lib/auth';

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
// `email` is read as optional until the backend field lands in types.ts
const initials = (label?: string) => (label ?? '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';

/** Header account control: "Sign in" + popover when signed out; avatar menu when signed in. */
export default function AccountMenu({ account, showUsage = true }: { account: Account; showUsage?: boolean }) {
    const { auth, me, signInOpen, setSignInOpen } = account;
    const [menu, setMenu] = useState(false);
    const { busy, error, choose } = useSignIn();
    const signInRef = useDismiss<HTMLDivElement>(signInOpen, () => setSignInOpen(false));
    const menuRef = useDismiss<HTMLDivElement>(menu, () => setMenu(false));

    useEffect(() => { if (auth.status === 'in') setSignInOpen(false); }, [auth.status, setSignInOpen]);

    if (auth.status === 'in') {
        const who = me?.email ?? (me?.wallet ? short(me.wallet) : auth.label);
        return (
            <div ref={menuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12 }}>
                {showUsage && me && <UsageMeter used={me.usage.charts_today} limit={me.usage.limit} plan={me.plan === 'pro' ? 'Pro' : 'Free'} />}
                <button type="button" className="ui-avatar" aria-label={`Account: ${who}`} onClick={() => setMenu(!menu)}>{initials(who)}</button>
                {menu && (
                    <div style={{ position: 'absolute', right: 0, top: 44, zIndex: 30 }}>
                        <Popover width={220} padding={8} label="Account">
                            <div className="ui-mono" style={{ padding: '4px 12px', color: 'var(--text-tertiary)' }}>{who}</div>
                            <Button variant="ghost" size="sm" icon={LayoutGrid} fullWidth href="/charts" style={{ justifyContent: 'flex-start' }}>My charts</Button>
                            {DEV_AUTH
                                ? <div style={{ padding: '4px 12px 8px', font: '400 13px/18px var(--font-sans)', color: 'var(--text-secondary)' }}>Dev auth is on (<code>Bearer dev</code>).</div>
                                : <Button variant="ghost" size="sm" icon={LogOut} fullWidth style={{ justifyContent: 'flex-start' }} onClick={() => { setMenu(false); signOut(); }}>Sign out</Button>}
                        </Popover>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div ref={signInRef} style={{ position: 'relative' }}>
            <Button variant="secondary" size="sm" onClick={() => setSignInOpen(!signInOpen)}>Sign in</Button>
            {signInOpen && (
                <div style={{ position: 'absolute', right: 0, top: 44, zIndex: 30 }}>
                    <SignInPopover onSelect={choose} busy={busy} error={error} unavailable={!LOGIN_CONFIGURED} />
                </div>
            )}
        </div>
    );
}
