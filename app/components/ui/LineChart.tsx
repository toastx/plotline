import type { CSSProperties } from 'react';


export type MiniSeries = { name: string; values: number[]; color?: string };
export type MiniAnnotation = { index: number; label?: string; tone?: 'accent' };

/** Seeded random walk drifting to `end` percent: demo series for the marketing gallery and hero fragments. */
export function walk(seed: number, n: number, end: number, vol: number): number[] {
    let s = seed;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    let v = 0;
    const raw = [0];
    for (let i = 1; i < n; i++) { v += (r() - 0.5) * vol; raw.push(v); }
    return raw.map((x, i) => 100 + x - (raw[n - 1] * i) / (n - 1) + end * Math.pow(i / (n - 1), 1.4));
}

/** Small flat chart for marketing surfaces (the product chart is MultiLayerCanvas). Heat, hairline and report only differ in stroke and fill. */
export function LineChart({ series, variant = 'hairline', annotations = [], width = 292, height = 150, compact = true, style }: {
    series: MiniSeries[];
    variant?: 'heat' | 'hairline' | 'report';
    annotations?: MiniAnnotation[];
    width?: number;
    height?: number;
    compact?: boolean;
    style?: CSSProperties;
}) {
    const pad = compact ? { l: 8, r: 8, t: 10, b: 10 } : { l: 16, r: 64, t: 24, b: 32 };
    const all = series.flatMap(s => s.values), min = Math.min(...all), span = Math.max(...all) - min || 1, n = series[0].values.length;
    const X = (i: number) => pad.l + (i / Math.max(1, n - 1)) * (width - pad.l - pad.r);
    const Y = (v: number) => pad.t + (1 - (v - min) / span) * (height - pad.t - pad.b);
    const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
    const baseY = height - pad.b;
    const s0 = series[0], c0 = s0?.color ?? 'var(--chart-stroke)';
    const pk = s0 ? s0.values.indexOf(Math.max(...s0.values)) : 0;
    const stemStep = Math.max(1, Math.floor(n / 18));
    return (
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: 'block', ...style }} preserveAspectRatio="none" aria-hidden="true">
            {variant !== 'hairline' && [0.25, 0.55, 0.85].map(f => (
                <line key={f} x1={pad.l} x2={width - pad.r} y1={pad.t + f * (baseY - pad.t)} y2={pad.t + f * (baseY - pad.t)} stroke="var(--border-hairline)" strokeDasharray="2 3" />
            ))}
            {variant === 'report' && (
                <>
                    <line x1={pad.l} x2={width - pad.r} y1={pad.t} y2={pad.t} stroke="var(--border-hairline)" />
                    <line x1={pad.l} x2={width - pad.r} y1={baseY} y2={baseY} stroke="var(--border-hairline)" />
                    {[0.25, 0.5, 0.75].map(f => (
                        <line key={f} x1={pad.l + f * (width - pad.l - pad.r)} x2={pad.l + f * (width - pad.l - pad.r)} y1={pad.t} y2={baseY} stroke="var(--border-hairline)" strokeDasharray="2 3" />
                    ))}
                </>
            )}
            {variant === 'hairline' && s0 && s0.values.map((v, i) => i % stemStep === 0 && (
                <line key={i} x1={X(i)} x2={X(i)} y1={Y(v)} y2={baseY} stroke={c0} strokeOpacity="0.32" strokeWidth="1" />
            ))}
            {series.map((s, si) => {
                const c = s.color ?? 'var(--chart-stroke)';
                return (
                    <g key={si}>
                        {variant !== 'hairline' && si === 0 && <path d={`${path(s.values)} L${X(n - 1)} ${baseY} L${X(0)} ${baseY} Z`} fill={c} opacity={variant === 'report' ? '0.1' : '0.18'} />}
                        <path d={path(s.values)} fill="none" stroke={c} strokeWidth={variant === 'hairline' ? 1.5 : variant === 'report' ? 2.5 : compact ? 2 : 2.25} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    </g>
                );
            })}
            {variant === 'report' && s0 && <circle cx={X(pk)} cy={Y(s0.values[pk])} r={3} fill={c0} stroke="var(--surface-1)" strokeWidth="1.5" />}
            {annotations.map((a, i) => {
                const x = X(a.index), y = Y(series[0].values[a.index]);
                return (
                    <g key={i}>
                        <line x1={x} x2={x} y1={y} y2={baseY} stroke="var(--text-primary)" strokeOpacity="0.3" strokeDasharray="2 3" />
                        <circle cx={x} cy={y} r={4} fill={a.tone === 'accent' ? 'var(--accent-fill)' : 'var(--accent-highlight)'} stroke="var(--surface-1)" strokeWidth="2" />
                    </g>
                );
            })}
        </svg>
    );
}
