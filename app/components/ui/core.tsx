"use client";

import Link from 'next/link';
import { useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { ChevronDown as ChevronDownIcon, X as XIcon, type LucideIcon } from 'lucide-react';
import './ui.css';

export type IconType = LucideIcon | ((props: { size?: number }) => ReactNode);

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'highlight' | 'ink';
    size?: 'md' | 'sm';
    icon?: IconType;
    iconRight?: IconType;
    iconOnly?: boolean;
    fullWidth?: boolean;
    /** Renders a link instead of a button. */
    href?: string;
    children?: ReactNode;
};

/** Full-pill button. `iconOnly` hides the children (pass `aria-label`). */
export function Button({ variant = 'primary', size = 'md', icon: Icon, iconRight: IconR, iconOnly, fullWidth, href, children, className, ...rest }: ButtonProps) {
    const px = size === 'md' ? 20 : 16;
    const body = (
        <>
            {Icon && <Icon size={px} />}
            {!iconOnly && children}
            {IconR && <IconR size={px} />}
        </>
    );
    const attrs = { className: `ui-btn${className ? ' ' + className : ''}`, 'data-variant': variant, 'data-size': size, 'data-full': fullWidth || undefined, 'data-icon-only': iconOnly || undefined };
    if (href) return <Link href={href} style={rest.style} {...attrs}>{body}</Link>;
    return <button type="button" {...attrs} {...rest}>{body}</button>;
}

type ChipProps = {
    icon?: IconType;
    /** Leading node, e.g. a TokenLogo. */
    logo?: ReactNode;
    label?: ReactNode;
    caret?: boolean;
    active?: boolean;
    dashed?: boolean;
    /** Colour swatch before the label. */
    dot?: string;
    onClick?: () => void;
    onRemove?: () => void;
    className?: string;
    style?: CSSProperties;
    title?: string;
};

/** 32px pill: spec chips, suggestions, "Did you mean" options. A button when it has `onClick`. */
export function Chip({ icon: Icon, logo, label, caret, active, dashed, dot, onClick, onRemove, className, style, title }: ChipProps) {
    const inner = (
        <>
            {logo}
            {Icon && <Icon size={16} />}
            {dot && <span className="ui-chip-dot" style={{ background: dot }} />}
            <span>{label}</span>
            {caret && <ChevronDownIcon />}
            {onRemove && (
                <span className="ui-chip-x" role="button" aria-label="Remove" onClick={e => { e.stopPropagation(); onRemove(); }}><XIcon size={14} /></span>
            )}
        </>
    );
    const attrs = { className: `ui-chip${className ? ' ' + className : ''}`, style, title, 'data-active': active || undefined, 'data-logo': logo ? true : undefined, 'data-dashed': dashed || undefined };
    return onClick ? <button type="button" onClick={onClick} {...attrs}>{inner}</button> : <span {...attrs}>{inner}</span>;
}
export function Badge({ tone = 'highlight', icon: Icon, children, style }: { tone?: 'highlight' | 'accent' | 'neutral' | 'positive' | 'negative' | 'outline'; icon?: IconType; children: ReactNode; style?: CSSProperties }) {
    return <span className="ui-badge" data-tone={tone} style={style}>{Icon && <Icon size={12} />}{children}</span>;
}

export function Card({ variant = 'elevated', padding = 24, radius = 'lg', children, style, className, ...rest }: HTMLAttributes<HTMLDivElement> & { variant?: 'elevated' | 'interactive' | 'action'; padding?: number; radius?: 'md' | 'lg' }) {
    return (
        <div className={`ui-card${className ? ' ' + className : ''}`} data-variant={variant} data-interactive={variant === 'interactive' || rest.onClick ? true : undefined}
            style={{ padding, borderRadius: radius === 'md' ? 'var(--radius-md)' : undefined, ...style }} {...rest}>{children}</div>
    );
}

/** Round token image with a lettered fallback. */
export function TokenLogo({ symbol = '', src, size = 20, style }: { symbol?: string; src?: string; size?: number; style?: CSSProperties }) {
    const [err, setErr] = useState(false);
    const base: CSSProperties = { width: size, height: size, borderRadius: 999, flexShrink: 0, ...style };
    // eslint-disable-next-line @next/next/no-img-element
    if (src && !err) return <img src={src} alt={symbol} onError={() => setErr(true)} style={{ ...base, objectFit: 'cover', background: 'var(--surface-1)' }} />;
    return (
        <span aria-label={symbol} style={{ ...base, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--accent-fill)', color: 'var(--on-accent-fill)', font: `500 ${Math.round(size * 0.42)}px/1 var(--font-sans)` }}>
            {symbol.slice(0, 1)}
        </span>
    );
}

export function TextField({ label, icon: Icon, size = 'md', hint, error, mono, className, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & { label?: string; icon?: IconType; size?: 'md' | 'sm'; hint?: string; error?: string; mono?: boolean }) {
    return (
        <label className={`ui-field${className ? ' ' + className : ''}`}>
            {label && <span className="ui-field-label">{label}</span>}
            <span className="ui-field-box" data-size={size} data-error={error ? true : undefined}>
                {Icon && <span style={{ color: 'var(--text-tertiary)', display: 'inline-flex' }}><Icon size={18} /></span>}
                <input data-mono={mono || undefined} {...rest} />
            </span>
            {(hint || error) && <span className="ui-field-hint" data-error={error ? true : undefined}>{error || hint}</span>}
        </label>
    );
}
