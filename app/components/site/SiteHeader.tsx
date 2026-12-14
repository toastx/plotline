"use client";

import type { ReactNode } from 'react';
import type { Account } from '@/lib/account';
import AccountMenu from './AccountMenu';

/** Wordmark left, account control right, optional `center` (hidden on narrow screens). `onHome` makes the wordmark return to the landing view instead of navigating. */
export default function SiteHeader({ account, onHome, center, maxWidth = 1280, padX = 24, showUsage = true }: { account: Account; onHome?: () => void; center?: ReactNode; maxWidth?: number | string; padX?: number | string; showUsage?: boolean }) {
    return (
        <header style={{ position: 'relative', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', maxWidth, boxSizing: 'border-box', margin: '0 auto', padding: `20px ${typeof padX === 'number' ? `${padX}px` : padX}` }}>
            {onHome ? <button type="button" className="ui-wordmark" onClick={onHome}>plotline</button> : <a className="ui-wordmark" href="/">plotline</a>}
            {center && <div className="ui-header-center">{center}</div>}
            <AccountMenu account={account} showUsage={showUsage} />
        </header>
    );
}
