// Browser auth: Supabase session (X / Google OAuth, Sign in with Solana). Rust only verifies the JWT.
import { useEffect, useState } from 'react';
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

/** Redirects to the provider; the session is created by /auth/callback on the way back. 'x' is X's OAuth 2.0 provider. */
export async function signInWithProvider(provider: 'x' | 'google') {
    sessionStorage.setItem('plotline:resume', '1'); // OAuth leaves the page: the home shell reopens the builder with the saved prompt
    const { error } = await need().auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/auth/callback?next=/` } });
    if (error) throw error;
}

type SolanaProvider = { isPhantom?: boolean; connect?: () => Promise<{ publicKey: { toString(): string } }> } & Record<string, unknown>;
declare global {
    interface Window { solana?: SolanaProvider; phantom?: { solana?: SolanaProvider }; backpack?: { solana?: SolanaProvider } }
}

const injectedWallet = () => {
    const wallet = window.phantom?.solana ?? window.backpack?.solana ?? window.solana;
    if (!wallet) throw new Error('No Solana wallet found. Install Phantom or Backpack and reload.');
    return wallet;
};

/** The injected wallet's address (Phantom or Backpack, else `window.solana`), asking it to connect if needed. No login. */
export async function connectedAddress() {
    const connect = injectedWallet().connect;
    if (!connect) throw new Error('This wallet cannot be connected from the page.');
    return (await connect()).publicKey.toString();
}

/** Sign in with Solana through an injected wallet. No redirect: the session arrives via onAuthStateChange. */
export async function signInWithSolana() {
    const wallet = injectedWallet();
    const { error } = await need().auth.signInWithWeb3({
        chain: 'solana',
        statement: 'Sign in to plotline', // Phantom requires a statement, and it must be a single line
        wallet: wallet as never, // our injected-provider shape is narrower than the SDK's SolanaWallet
    });
    if (error) throw error;
}

export const signOut = () => supabase()?.auth.signOut();
