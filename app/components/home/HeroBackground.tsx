import { FileText, MapPin, TrendingUp } from 'lucide-react';
import { LineChart, walk } from '@/components/ui/LineChart';

function rng(seed: number) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function smooth(p: number[][]) {
    let d = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`;
    for (let i = 0; i < p.length - 1; i++) {
        const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
        d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
}
function pricePath(seed: number, y0: number, amp: number, trend: number, n: number) {
    const r = rng(seed);
    let v = 0;
    const pts: number[][] = [];
    for (let i = 0; i <= n; i++) { v += (r() - 0.5) * amp + trend; pts.push([-120 + (i / n) * 1840, y0 + v]); }
    return smooth(pts);
}

const GRAIN = "url(\"data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.235 0 0 0 0 0.19 0 0 0 0 0.357 0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";
const grain = (o: number) => <div aria-hidden="true" style={{ position: 'absolute', inset: 0, backgroundImage: GRAIN, opacity: o, mixBlendMode: 'multiply', pointerEvents: 'none' }} />;
const layerBox = { position: 'absolute', inset: 0, pointerEvents: 'none' } as const;
const svgFill = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;

type Ribbon = { seed: number; y: number; amp: number; trend: number; w: number; c: string; edge: number; dur: number; k: 'a' | 'b'; o?: number };
const RIBBONS: Ribbon[] = [
    { seed: 3, y: 190, amp: 46, trend: -0.6, w: 150, c: '#E2DFFE', edge: 0.35, dur: 70, k: 'a' },
    { seed: 9, y: 840, amp: 50, trend: -1.4, w: 170, c: '#E2DFFE', edge: 0.35, dur: 84, k: 'b' },
    { seed: 14, y: 290, amp: 34, trend: 1.1, w: 70, c: '#D8D2FB', edge: 0.5, dur: 56, k: 'b' },
    { seed: 21, y: 760, amp: 40, trend: -0.8, w: 52, c: '#CBC3F8', edge: 0.6, dur: 48, k: 'a' },
    { seed: 5, y: 250, amp: 30, trend: 1.6, w: 2.5, c: '#AB9FF2', edge: 0, dur: 40, k: 'a' },
    { seed: 33, y: 700, amp: 34, trend: -1.9, w: 2, c: '#AB9FF2', edge: 0, dur: 36, k: 'b' },
    { seed: 41, y: 900, amp: 24, trend: -0.6, w: 1.25, c: '#3C315B', edge: 0, dur: 44, k: 'a', o: 0.3 },
    { seed: 57, y: 120, amp: 20, trend: 0.4, w: 1.25, c: '#3C315B', edge: 0, dur: 52, k: 'b', o: 0.22 },
];

function Ribbons({ animate }: { animate: boolean }) {
    return (
        <div aria-hidden="true" style={layerBox}>
            <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" style={svgFill}>
                {RIBBONS.map((l, i) => {
                    const d = pricePath(l.seed, l.y, l.amp, l.trend, 40);
                    return (
                        <g key={i} style={{ animation: animate ? `pl-drift-${l.k} ${l.dur}s ease-in-out infinite alternate` : 'none' }}>
                            <path d={d} fill="none" stroke={l.c} strokeWidth={l.w} strokeLinecap="round" strokeLinejoin="round" opacity={l.o ?? 1} />
                            {l.edge > 0 && <path d={d} fill="none" stroke="#AB9FF2" strokeWidth={1.5} opacity={l.edge} />}
                        </g>
                    );
                })}
            </svg>
            {grain(0.45)}
        </div>
    );
}

function Fields({ animate }: { animate: boolean }) {
    const sweep = pricePath(77, 760, 60, -12, 34);
    return (
        <div aria-hidden="true" style={{ ...layerBox, background: 'radial-gradient(60% 55% at 12% 18%, #E2DFFE 0%, rgba(226,223,254,0) 70%), radial-gradient(50% 60% at 92% 30%, rgba(171,159,242,.45) 0%, rgba(171,159,242,0) 70%), radial-gradient(70% 50% at 50% 110%, rgba(171,159,242,.55) 0%, rgba(171,159,242,0) 65%), radial-gradient(40% 40% at 78% 88%, rgba(60,49,91,.10) 0%, rgba(60,49,91,0) 70%), #F5F2FF' }}>
            <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" style={{ ...svgFill, animation: animate ? 'pl-drift-a 60s ease-in-out infinite alternate' : 'none' }}>
                <path d={sweep} fill="none" stroke="#FFFFFF" strokeWidth={28} strokeLinecap="round" opacity={0.35} />
                <path d={sweep} fill="none" stroke="#AB9FF2" strokeWidth={3} strokeLinecap="round" opacity={0.55} />
            </svg>
            {grain(0.6)}
        </div>
    );
}

const pill = { position: 'absolute', display: 'flex', alignItems: 'center', gap: 6, borderRadius: 9999, pointerEvents: 'none', whiteSpace: 'nowrap' } as const;
const frag = (seed: number, end: number, vol: number, color: string) => [{ name: 'x', values: walk(seed, 40, end, vol), color }];

/** Floating annotated chart fragments (design 1c). Positions are in a 1440x900 frame. */
function Fragments() {
    return (
        <div aria-hidden="true" style={layerBox}>
            {grain(0.45)}
            <div style={{ position: 'absolute', left: 150, top: 640, width: 220, padding: 14, borderRadius: 16, background: '#E2DFFE', opacity: 0.6, transform: 'scale(.85) rotate(-3deg)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ font: '400 11px/14px var(--font-mono)', color: '#3C315B' }}>JUP · 90D</span>
                <LineChart series={frag(19, 64, 18, '#3C315B')} width={192} height={56} />
            </div>
            <div style={{ position: 'absolute', right: 180, top: 110, width: 250, padding: 16, borderRadius: 20, background: '#FFFFFF', border: '1px solid rgba(60,49,91,.12)', transform: 'rotate(2deg)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', font: '500 13px/16px var(--font-sans)', color: '#3C315B' }}><span>BONK</span><span>$0.0000700</span></div>
                <LineChart series={frag(7, 227, 30, '#AB9FF2')} variant="heat" width={218} height={64} />
            </div>
            <div style={{ ...pill, left: 120, top: 150, height: 44, padding: '0 20px', background: '#FFFFFF', border: '1px solid rgba(60,49,91,.12)', font: '500 16px/20px var(--font-sans)', color: '#16795C', transform: 'rotate(-2deg)' }}><TrendingUp size={18} />+227% since shared</div>
            <div style={{ ...pill, left: 330, top: 88, height: 26, padding: '0 10px', background: '#E2DFFE', font: '500 12px/16px var(--font-sans)', color: '#3C315B', opacity: 0.7 }}><MapPin size={12} />Coinbase listing</div>
            <div style={{ position: 'absolute', right: 150, top: 650, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '12px 22px', borderRadius: 14, border: '1.5px dashed #3C315B', color: '#3C315B', transform: 'rotate(-4deg)', background: '#F5F2FF' }}>
                <span style={{ font: '500 11px/14px var(--font-sans)', letterSpacing: 1.2, textTransform: 'uppercase' }}>Shared</span>
                <span style={{ font: '400 18px/24px var(--font-mono)' }}>at $0.0000214</span>
            </div>
            <div style={{ position: 'absolute', right: 420, top: 740, width: 160, padding: 10, borderRadius: 12, background: '#E2DFFE', opacity: 0.5, transform: 'scale(.8) rotate(3deg)' }}>
                <LineChart series={frag(12, 38, 24, '#3C315B')} width={140} height={40} />
            </div>
            <div style={{ ...pill, left: 560, top: 770, height: 24, padding: '0 10px', background: '#E2DFFE', font: '500 11px/16px var(--font-sans)', color: '#3C315B', opacity: 0.55 }}><FileText size={11} />Published · Nov 14</div>
        </div>
    );
}

export type HeroVariant = 'ribbons' | 'fields' | 'fragments';

/** Home hero art: flat lavender chart ribbons (1a), soft fields with one sweeping line (1b) or floating chart fragments (1c). */
export default function HeroBackground({ variant = 'ribbons', animate = true }: { variant?: HeroVariant; animate?: boolean }) {
    return variant === 'ribbons' ? <Ribbons animate={animate} /> : variant === 'fields' ? <Fields animate={animate} /> : <Fragments />;
}
