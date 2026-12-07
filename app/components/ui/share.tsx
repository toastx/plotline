import Link from 'next/link';
import type { ReactNode } from 'react';
import { Check, Copy, Repeat2 } from 'lucide-react';
import { Badge, Button, type IconType } from './core';
import './ui.css';

/** One output in the share sheet: what it is, where it works, and a copy/download/post action. */
export function ShareRow({ icon: Icon, format, platforms, action = 'Copy', actionIcon: ActionIcon = Copy, onAction, href, done }: {
    icon: IconType;
    format: string;
    platforms?: string;
    action?: string;
    actionIcon?: IconType;
    onAction?: () => void;
    /** Makes the action a link (download, post). */
    href?: string;
    done?: boolean;
}) {
    const Ic = done ? Check : ActionIcon;
    const label = done ? 'Copied' : action;
    return (
        <div className="ui-share-row">
            <span style={{ color: 'var(--text-secondary)', display: 'inline-flex' }}><Icon size={20} /></span>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span style={{ font: '500 14px/20px var(--font-sans)' }}>{format}</span>
                {platforms && <span style={{ font: '400 12px/16px var(--font-sans)', color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{platforms}</span>}
            </div>
            {href
                ? <a className="ui-share-act" href={href} target="_blank" rel="noopener noreferrer" onClick={onAction}><Ic size={16} />{label}</a>
                : <button type="button" className="ui-share-act" data-done={done || undefined} onClick={onAction}><Ic size={16} />{label}</button>}
        </div>
    );
}

/** My-charts card: 16:9 preview, title, date, optional badge and a Re-share action. */
export function ThumbnailCard({ title, date, badge, preview, href, onReshare, ratio }: { title: string; date: string; badge?: string; preview: ReactNode; href: string; onReshare?: () => void; /** CSS aspect-ratio of the preview frame (default 16 / 9). */ ratio?: string }) {
    return (
        <div className="ui-thumb">
            <div className="ui-thumb-frame" style={ratio ? { aspectRatio: ratio } : undefined}>
                {preview}
                <Link href={href} aria-label={title} style={{ position: 'absolute', inset: 0 }} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ font: '500 14px/20px var(--font-sans)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
                    <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{date}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    {badge && <Badge tone="highlight">{badge}</Badge>}
                    {onReshare && <Button variant="secondary" size="sm" icon={Repeat2} onClick={onReshare}>Re-share</Button>}
                </div>
            </div>
        </div>
    );
}

/** "3/5 today" with a bar per chart and the plan badge. The limit is hidden when unlimited (null). */
export function UsageMeter({ used, limit, plan }: { used: number; limit: number | null; plan: string }) {
    return (
        <span className="ui-meter">
            {limit !== null ? (
                <>
                    <span className="ui-mono">{used}/{limit} today</span>
                    <span className="ui-meter-bars" aria-hidden="true" data-full={used >= limit || undefined}>
                        {Array.from({ length: limit }, (_, i) => <span key={i} data-on={i < used || undefined} />)}
                    </span>
                </>
            ) : <span className="ui-mono">{used} today</span>}
            <span className="ui-meter-plan">{plan}</span>
        </span>
    );
}

export function CountdownRing({ progress, size = 16, stroke = 2, label }: { progress: number; size?: number; stroke?: number; label?: string }) {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, progress));
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label ?? `${Math.round(p * 100)}% remaining`} style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent-secondary)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p)} style={{ transition: 'stroke-dashoffset 1s linear' }} />
            </svg>
            {label && <span className="ui-mono" style={{ color: 'var(--text-tertiary)' }}>{label}</span>}
        </span>
    );
}
