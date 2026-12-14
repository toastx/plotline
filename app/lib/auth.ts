// Browser auth: Supabase session (Google OAuth, Sign in with Solana). Rust only verifies the JWT.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Adapter } from '@solana/wallet-adapter-base';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Local override: send `Bearer dev` (debug Rust builds with AUTH_DEV_USER_ID) and skip Supabase entirely. */
export const DEV_AUTH = process.env.NEXT_PUBLIC_DEV_AUTH === '1';
export const LOGIN_CONFIGURED = !!(SUPABASE_URL && SUPABASE_KEY);

let client: SupabaseClient | null | undefined;
/** The shared browser client, or null when the Supabase env vars are not set (the app then only has the dev path). */
export const supabase = () => (client ??= LOGIN_CONFIGURED ? createBrowserClient(SUPABASE_URL as string, SUPABASE_KEY as string) : null);

type AuthState = { status: 'loading' | 'out' | 'in'; label?: string };

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
function labelOf(u: User): string {
    const m = u.user_metadata ?? {};
    return m.user_name ?? m.name ?? u.email ?? (m.custom_claims?.address ? short(m.custom_claims.address) : 'Account');
}

/** Current auth state. The dev override counts as signed in. */
export function useAuth(): AuthState {
    const [state, setState] = useState<AuthState>(DEV_AUTH ? { status: 'in', label: 'dev user' } : { status: 'loading' });
    useEffect(() => {
        if (DEV_AUTH) return;
        const sb = supabase();
        if (!sb) { setState({ status: 'out' }); return; }
        const apply = (user: User | undefined) => setState(user ? { status: 'in', label: labelOf(user) } : { status: 'out' });
        sb.auth.getSession().then(({ data }) => apply(data.session?.user));
        const { data } = sb.auth.onAuthStateChange((_event, session) => apply(session?.user));
        return () => data.subscription.unsubscribe();
    }, []);
    return state;
}

const need = () => {
    const sb = supabase();
    if (!sb) throw new Error('Login is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.');
    return sb;
};

/** Redirects to the provider; the session is created by /auth/callback on the way back. */
export async function signInWithProvider(provider: 'google') {
    const { error } = await need().auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/auth/callback?next=/` } });
    if (error) throw error;
}

/** Opens the wallet-select modal and resolves with the chosen, connected wallet. Rejects if the modal is dismissed. */
export function useConnectWallet() {
    const { wallet, select } = useWallet();
    const { visible, setVisible } = useWalletModal();
    const pending = useRef<{ resolve: (w: ConnectedWallet) => void; reject: (e: Error) => void } | null>(null);
    useEffect(() => {
        const p = pending.current;
        if (!p || visible) return;
        pending.current = null;
        if (!wallet) return p.reject(new Error('No wallet selected.'));
        wallet.adapter.connect().then(() => p.resolve({ adapter: wallet.adapter, address: wallet.adapter.publicKey?.toBase58() ?? '' }), p.reject);
    }, [visible, wallet]);
    return useCallback(() => new Promise<ConnectedWallet>((resolve, reject) => {
        select(null); // a dismissed modal then reads as "no wallet", not as a stale earlier pick
        pending.current = { resolve, reject };
        setVisible(true);
    }), [select, setVisible]);
}
type ConnectedWallet = { adapter: Adapter; address: string };

/** Sign in with Solana through the picked wallet. No redirect: the session arrives via onAuthStateChange. */
export async function signInWithSolana(wallet: Adapter) {
    const { error } = await need().auth.signInWithWeb3({
        chain: 'solana',
        statement: 'Sign in to plotline', // Phantom requires a statement, and it must be a single line
        wallet: wallet as never, // the adapter's ReadonlyUint8Array output is the SDK's Uint8Array at runtime
    });
    if (error) throw error;
}

export const signOut = () => supabase()?.auth.signOut();
