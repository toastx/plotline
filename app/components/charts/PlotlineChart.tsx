'use client';
// The "Plotline" chart style (Claude Design: PlotlineChart.dc.html), drawn from real (spec, data).
import { ChartSpline, Download, MapPin, MousePointerClick, Sparkles, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChartData, ChartSpec } from '@plotline/types';
import { buildModel, fmtDay, fmtPct, fmtSignedUsd, partsText } from '@/lib/charts/model';
import { geometry, hoverAt, overlays, pctOf, rangeFrom, timeAt, tooltipPos, visibleRanges, walletLine, windowLines } from '@/lib/charts/plotline';
import './plotline.css';

export type PlotlineChartProps = {
    spec: ChartSpec;
    data: ChartData;
    /** Show the plotline wordmark in the footer. */
    wordmark?: boolean;
    /** Small pill next to the title, e.g. "Suggested". */
    tag?: string;
    plotHeight?: number;
    /** Replaces the "since Sep 6" subtitle next to the title. */
    subtitle?: string;
    showTitle?: boolean;
    /** Click on the plot reports the time under the pointer (e.g. to add an annotation there). */
    onPlotClick?: (t: number) => void;
    /** Fill the parent's height (iframe embed): the plot takes whatever the header and footer leave. */
    fill?: boolean;
    /** Static hover (unix seconds), shown until the pointer moves over the plot. */
    hoverT?: number;
    /** Text for the hint pill next to the static hover point, e.g. "Hover to inspect". */
    hoverHint?: string;
    /** Play the arrival: the first series draws left to right, the rest fades in behind it, the readouts settle. */
    animateIn?: boolean;
    /** Range segmented control (client-side window into the loaded data) + download button. Default true. */
    showToolbar?: boolean;
    /** Chart id: enables the download button (the PNG card from /api/render). */
    chartId?: string;
    showReadouts?: boolean;
    showFooter?: boolean;
    /** No background and no border, to sit on any page. */
    transparent?: boolean;
    borderless?: boolean;
};

export default function PlotlineChart({
    spec, data, wordmark = false, tag, plotHeight = 360, subtitle: subtitleProp, showTitle = true, onPlotClick, fill = false, hoverT, hoverHint, animateIn = false, showToolbar = true, chartId,
    showReadouts = true, showFooter = true, transparent = false, borderless = false,
}: PlotlineChartProps) {
    const plotRef = useRef<HTMLDivElement>(null);
    const uid = useId().replace(/:/g, '');
    const [size, setSize] = useState({ w: 800, h: plotHeight });
    useEffect(() => {
        const el = plotRef.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setSize(s => {
            const h = fill ? el.offsetHeight : plotHeight;
            return Math.abs(el.offsetWidth - s.w) > 1 || h !== s.h ? { w: el.offsetWidth, h } : s;
        }));
        ro.observe(el);
        return () => ro.disconnect();
    }, [fill, plotHeight]);
    const W = size.w, H = size.h;

    const m = useMemo(() => buildModel(spec, data), [spec, data]);
    const ranges = useMemo(() => visibleRanges(m), [m]);
    const [range, setRange] = useState('ALL');
    const active = ranges.includes(range) ? range : 'ALL';
    const from = rangeFrom(m, active), to = m.t1;
    const lines = useMemo(() => windowLines(m, from), [m, from]);
    const [focus, setFocus] = useState(0);
    const activeIdx = focus < lines.length ? focus : 0;
    const activeLine = lines[activeIdx] ?? lines[0];
    const drawOrder = useMemo(() => [...lines.keys()].filter(i => i !== activeIdx).reverse().concat(activeIdx), [lines, activeIdx]);
    const g = useMemo(() => {
        const avg = m.wallet?.avgBuy;
        return geometry(lines, from, to, W, H, avg ? [pctOf(lines[walletLine(m)], avg)] : [], activeIdx);
    }, [m, lines, from, to, W, H, activeIdx]);
    const o = useMemo(() => overlays(m, lines, g), [m, lines, g]);

    // The pointer wins over the static `hoverT`; leaving the plot falls back to it
    const [px, setPx] = useState<number | null>(null);
    const hoverTime = px !== null ? timeAt(g, from, to, px) : hoverT !== undefined ? Math.min(Math.max(hoverT, from), to) : null;
    const h = hoverTime !== null ? hoverAt(lines, g, hoverTime, activeIdx) : null;
    const tip = h && tooltipPos(h.hx, W, h.hy1, H);
    const wallet = spec.wallet && m.wallet ? { ...m.wallet, address: spec.wallet.address } : undefined;
    const dashOf = (line: 'solid' | 'dotted') => (line === 'dotted' ? '1.5 5' : undefined);
    const variant = spec.variant ?? 'heat';
    const subtitle = subtitleProp ?? (spec.range.to ? `${fmtDay(from)} – ${fmtDay(to)}` : `since ${fmtDay(from)}`);
    const peakFlip = g.peak.x - g.l < 72;

    return (
        <div className={`pl pl-card${transparent ? ' pl-card--clear' : ''}${borderless ? ' pl-card--borderless' : ''}${fill ? ' pl-card--fill' : ''}`} data-theme={spec.theme.mode}>
            <div className="pl-row">
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, minWidth: 0 }}>
                    {showTitle && <span className="pl-title">{spec.title}</span>}
                    <span className="pl-subtitle">{subtitle}</span>
                    {tag && <span className="pl-tag"><Sparkles size={12} />{tag}</span>}
                </div>
                {showToolbar && (
                    <div className="pl-tools">
                        {ranges.length > 1 && (
                            <div className="pl-seg" role="group" aria-label="Range">
                                {ranges.map(r => <button key={r} type="button" aria-pressed={r === active} onClick={() => { setRange(r); setPx(null); }}>{r}</button>)}
                            </div>
                        )}
                        {chartId && <a className="pl-dl" href={`/api/render/${encodeURIComponent(chartId)}?size=card`} download={`${chartId}.png`} aria-label="Download image"><Download size={16} /></a>}
                    </div>
                )}
            </div>

            {showReadouts && <div className={`pl-readouts${animateIn ? ' pl-settle' : ''}`}>
                {lines.map((l, i) => {
                    const body = (
                        <>
                            <span className="pl-sym"><span className="pl-dot" style={{ background: l.color }} />{l.label}</span>
                            <span style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                                <span className="pl-price">
                                    <span className="pl-price-dim">{l.price.muted}</span>{l.price.strong}<span className="pl-price-dim">{l.price.tail}</span>
                                </span>
                                <span className="pl-change" style={{ color: l.change >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{fmtPct(l.change)}</span>
                            </span>
                        </>
                    );
                    return lines.length > 1 ? (
                        <button key={l.label} type="button" className="pl-readout pl-readout-btn" aria-pressed={i === activeIdx}
                            data-dim={i !== activeIdx || undefined} onClick={() => setFocus(i)}>
                            {body}
                        </button>
                    ) : (
                        <div key={l.label} className="pl-readout">{body}</div>
                    );
                })}
                {wallet && (
                    <span className="pl-wallet">
                        <Wallet size={14} />
                        <span>{`${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}`}</span>
                        <span style={{ color: wallet.realized >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{partsText(fmtSignedUsd(wallet.realized))} realized</span>
                        <span style={{ color: 'var(--text-tertiary)' }}>·</span>
                        <span style={{ color: wallet.unrealized >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{partsText(fmtSignedUsd(wallet.unrealized))} unrealized</span>
                    </span>
                )}
            </div>}

            <div ref={plotRef} className="pl-plot" style={{ ...(fill ? { flex: 1, minHeight: 160 } : { height: plotHeight }), cursor: onPlotClick ? 'pointer' : undefined }}
                onPointerMove={e => setPx(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setPx(null)}
                onClick={onPlotClick ? () => hoverTime !== null && onPlotClick(hoverTime) : undefined}>
                <svg width={W} height={H} aria-hidden>
                    <defs>
                        <linearGradient id={`${uid}-area`} gradientUnits="userSpaceOnUse" x1={0} y1={g.top} x2={0} y2={g.bottom}>
                            <stop offset="0" stopColor={activeLine.color} stopOpacity={variant === 'report' ? 0.16 : 0.26} />
                            <stop offset="1" stopColor={activeLine.color} stopOpacity={variant === 'report' ? 0 : 0.02} />
                        </linearGradient>
                        <linearGradient id={`${uid}-stem`} gradientUnits="userSpaceOnUse" x1={0} y1={g.top} x2={0} y2={g.bottom}>
                            <stop offset="0" stopColor={activeLine.color} stopOpacity={0.5} />
                            <stop offset="1" stopColor={activeLine.color} stopOpacity={0.04} />
                        </linearGradient>
                    </defs>
                    {variant === 'report' && (
                        <>
                            <line x1={g.l} x2={g.r} y1={g.top} y2={g.top} stroke="var(--border-hairline)" />
                            <line x1={g.l} x2={g.r} y1={g.bottom} y2={g.bottom} stroke="var(--border-hairline)" />
                            {g.xTicks.map(k => <line key={`xg-${k.left}`} x1={k.left} x2={k.left} y1={g.top} y2={g.bottom} stroke="var(--border-hairline)" strokeDasharray="3 3" />)}
                        </>
                    )}
                    {variant !== 'hairline' && g.yTicks.map(k => (
                        <line key={`yg-${k.label}`} x1={g.l} x2={g.r} y1={k.top} y2={k.top} stroke="var(--border-hairline)" strokeDasharray="2 4" />
                    ))}
                    <line x1={g.l} x2={g.r} y1={g.zeroY} y2={g.zeroY} stroke="var(--text-tertiary)" strokeOpacity={0.35} strokeDasharray="2 4" />
                    <g className={animateIn ? 'pl-in-2' : undefined}>
                        {variant === 'hairline'
                            ? g.stems.map(s => (
                                <line key={s.t} x1={s.x} x2={s.x} y1={s.y} y2={g.bottom}
                                    stroke={h ? activeLine.color : `url(#${uid}-stem)`}
                                    strokeOpacity={h ? (s.t >= h.t ? 0.38 : 0.14) : 1} />
                            ))
                            : <path d={g.areaPath} fill={`url(#${uid}-area)`} />}
                    </g>
                    <g className={animateIn ? 'pl-in-3' : undefined}>
                        {o.anchor && <line x1={o.anchor.x} x2={o.anchor.x} y1={g.top} y2={g.bottom} stroke="#FF8600" strokeWidth={1.5} strokeDasharray="4 4" />}
                        {o.events.map(e => <line key={e.x} x1={e.x} x2={e.x} y1={28} y2={e.y} stroke="var(--text-tertiary)" strokeOpacity={0.6} strokeDasharray="1 3" />)}
                        {o.avg && <line x1={g.l} x2={g.r} y1={o.avg.y} y2={o.avg.y} stroke="var(--positive)" strokeOpacity={0.8} strokeDasharray="6 4" />}
                    </g>
                    {/* drawn back to front so the focused series sits on top */}
                    {drawOrder.map(i => {
                        const isMain = i === activeIdx;
                        return (
                            <path key={lines[i].label} d={g.paths[i]} fill="none" stroke={lines[i].color}
                                strokeWidth={isMain ? (variant === 'report' ? 2.75 : variant === 'heat' ? 2.25 : 1.75) : 1.5}
                                strokeOpacity={isMain ? 1 : 0.62}
                                strokeDasharray={animateIn && !i ? undefined : dashOf(lines[i].line)} strokeLinejoin="round" strokeLinecap="round"
                                pathLength={animateIn && !i ? 1 : undefined} className={animateIn ? (i ? 'pl-in-1' : 'pl-draw') : undefined} />
                        );
                    })}
                    {variant === 'report' && (
                        <g className={animateIn ? 'pl-in-3' : undefined}>
                            <circle cx={g.peak.x} cy={g.peak.y} r={4} fill={activeLine.color} stroke="var(--bg-canvas)" strokeWidth={1.5} />
                            <text x={peakFlip ? g.peak.x + 8 : g.peak.x - 8} y={Math.max(g.top + 10, g.peak.y - 10)}
                                textAnchor={peakFlip ? 'start' : 'end'} fill={activeLine.color}
                                style={{ font: '500 11px/14px var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                                {lines.length > 1 ? g.peak.pctLabel : g.peak.rawPrice}
                            </text>
                        </g>
                    )}
                    {h && <line x1={h.hx} x2={h.hx} y1={g.top} y2={g.bottom} stroke={activeLine.color} strokeWidth={1.5} />}
                    {h && h.ys.filter(pt => !pt.focus).map((pt, j) => <circle key={j} cx={h.hx} cy={pt.y} r={3.5} fill={pt.color} opacity={0.75} />)}
                    {h && <circle cx={h.hx} cy={h.hy1} r={5.5} fill="var(--bg-canvas)" stroke={activeLine.color} strokeWidth={2} />}
                    {o.trades.map(t => <path key={t.d} className={animateIn ? 'pl-in-3' : undefined} d={t.d} fill={t.kind === 'buy' ? 'var(--positive)' : 'var(--negative)'} stroke="var(--bg-canvas)" strokeWidth={1.5} strokeLinejoin="round" />)}
                </svg>
                {g.yTicks.map(k => <span key={k.label} className="pl-tick" style={{ left: 0, top: k.top, transform: 'translateY(-50%)' }}>{k.label}</span>)}
                {g.xTicks.map(k => <span key={k.left} className="pl-tick" style={{ left: k.left, bottom: 0, transform: 'translateX(-50%)' }}>{k.label}</span>)}
                {o.events.map(e => e.pill && (
                    <span key={e.x} className={`pl-pill${animateIn ? ' pl-in-3' : ''}`} style={{ left: e.pill.cx, top: 4, transform: 'translateX(-50%)' }}>
                        <span className="pl-dot" style={{ width: 6, height: 6, background: '#AEB8FE' }} />{e.pill.text}
                    </span>
                ))}
                {o.anchor && (
                    <span className={`pl-pill pl-pill-anchor${animateIn ? ' pl-in-3' : ''}`} style={{ left: o.anchor.labelX, top: 4, transform: o.anchor.flip ? 'translateX(-100%)' : undefined }}>
                        <MapPin size={12} />{o.anchor.label}
                    </span>
                )}
                {o.anchor?.since && (
                    <span className={`pl-pill pl-pill-since${animateIn ? ' pl-in-3' : ''}`} style={{
                        left: o.anchor.since.x, top: o.anchor.since.y, transform: 'translate(calc(-100% - 10px), -130%)',
                        background: o.anchor.since.up ? 'var(--positive)' : 'var(--negative)',
                    }}>
                        {o.anchor.since.up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{o.anchor.since.text}
                    </span>
                )}
                {o.avg && <span className="pl-avg" style={{ left: g.l, top: o.avg.y }}>{o.avg.label}</span>}
                {h && tip && (
                    <div className="pl-tip" style={tip}>
                        <span className="pl-tip-date">{h.date}</span>
                        {h.rows.map(r => (
                            <div key={r.label} className="pl-tip-row">
                                <span className="pl-dot" style={{ background: r.color }} />
                                <span className="pl-tip-sym">{r.label}</span>
                                <span className="pl-tip-val">{r.value}</span>
                            </div>
                        ))}
                    </div>
                )}
                {h && hoverHint && (
                    <span className="pl-hint" style={{ left: h.hx + 14, top: Math.min(h.hy1 + 20, g.bottom - 36) }}><MousePointerClick size={13} />{hoverHint}</span>
                )}
            </div>

            {showFooter && <div className="pl-footer">
                <span className="pl-credit">Data by CoinGecko</span>
                {wordmark && <a className="pl-mark" href="/" target="_top"><ChartSpline size={15} color={activeLine.color} />plotline</a>}
            </div>}
        </div>
    );
}
