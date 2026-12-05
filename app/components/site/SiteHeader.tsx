"use client";

import type { Account } from '@/lib/account';
import AccountMenu from './AccountMenu';

/** Wordmark left, account control right. `onHome` makes the wordmark return to the landing view instead of navigating. */
export default function SiteHeader({ account, onHome, maxWidth = 1280, padX = 24, showUsage = true }: { account: Account; onHome?: () => void; maxWidth?: number; padX?: number; showUsage?: boolean }) {
    return (
        <header style={{ position: 'relative', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', maxWidth, boxSizing: 'border-box', margin: '0 auto', padding: `20px ${padX}px` }}>
            {onHome ? <button type="button" className="ui-wordmark" onClick={onHome}>plotline</button> : <a className="ui-wordmark" href="/">plotline</a>}
            <AccountMenu account={account} showUsage={showUsage} />
        </header>
    );
}
