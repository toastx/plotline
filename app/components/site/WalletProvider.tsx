"use client";

import type { ReactNode } from 'react';
import { WalletProvider } from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import '@solana/wallet-adapter-react-ui/styles.css';
import './wallet.css';

/** Wallet Standard auto-detects every installed wallet (Phantom, Backpack, Solflare, Brave...), so no adapters are listed. */
export default function Wallets({ children }: { children: ReactNode }) {
    return <WalletProvider wallets={[]}><WalletModalProvider>{children}</WalletModalProvider></WalletProvider>;
}
