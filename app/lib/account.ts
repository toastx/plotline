// Account state shared by every page header: auth session, /v1/me (plan + usage) and the sign-in popover.
import { useCallback, useEffect, useState } from 'react';
import type { MeResponse } from '@plotline/types';
import { signInWithProvider, signInWithSolana, useAuth, useConnectWallet } from './auth';
import { getMe } from './client-api';

export function useAccount() {
    const auth = useAuth();
    const [me, setMe] = useState<MeResponse | null>(null);
    const [signInOpen, setSignInOpen] = useState(false);
    const refreshMe = useCallback(() => { getMe().then(setMe).catch(() => setMe(null)); }, []);
    useEffect(() => {
        if (auth.status === 'in') refreshMe();
        else setMe(null);
    }, [auth.status, refreshMe]);
    return { auth, me, refreshMe, signInOpen, setSignInOpen };
}
export type Account = ReturnType<typeof useAccount>;

/** The sign-in methods with their in-flight and error state (shared by the header menu and the Share popover). */
export function useSignIn() {
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const connectWallet = useConnectWallet();
    const choose = useCallback(async (m: 'google' | 'wallet') => {
        setBusy(m);
        setError(null);
        try {
            await (m === 'wallet' ? connectWallet().then(w => signInWithSolana(w.adapter)) : signInWithProvider(m));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        // OAuth navigates away; the wallet flow ends here and the session arrives through onAuthStateChange
        setBusy(null);
    }, [connectWallet]);
    return { busy, error, choose };
}
