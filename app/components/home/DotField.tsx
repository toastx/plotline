"use client";

import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from './fx';

/** The line (fractions of the canvas): a rising price curve with a live end, or a calm sine wave across the whole width (`freq` in cycles). */
type Line = { y0: number } & ({ shape: 'rise'; rise: number } | { shape: 'sine'; amp: number; freq: number });
/** Where the line stops, and the soft mask that keeps it quiet behind the headline. */
type Field = Line & { maskY: number; maskW: number; maskH: number; endU: number };

export const HERO_FIELD: Field = { shape: 'rise', y0: 0.7, rise: 0.46, maskY: 0.3, maskW: 0.5, maskH: 0.24, endU: 0.95 };
export const CLOSE_FIELD: Field = { shape: 'rise', y0: 0.82, rise: 0.5, maskY: 0.42, maskW: 0.42, maskH: 0.3, endU: 0.86 };
export const NEW_CHAT_FIELD: Field = { shape: 'sine', y0: 0.68, amp: 0.07, freq: 1.5, maskY: 0.5, maskW: 0.38, maskH: 0.3, endU: 1 };

const GAP = 14;
const LEVELS = 8;
const TAU = Math.PI * 2;

/** Halftone backdrop: a line drawn as a dot matrix. Dots swell along the line and its area, and near the pointer. */
export default function DotField({ field, className, still }: { field: Field; className?: string; /** Draw once (and on resize) instead of animating, like reduced motion. */ still?: boolean }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const cv = ref.current, ctx = cv?.getContext('2d');
        if (!cv || !ctx) return;
        const calm = still || prefersReducedMotion();
        const blue: number[][] = Array.from({ length: LEVELS }, () => []);
        const ink: number[] = [];
        const start = performance.now();
        let W = 0, H = 0, raf = 0, visible = true, mx = -9999, my = -9999;

        const line = (x: number, t: number) => {
            const u = x / W;
            if (field.shape === 'sine') return H * (field.y0 + field.amp * Math.sin(u * field.freq * TAU - t * 0.25));
            return H * (field.y0 - field.rise / (1 + Math.exp(-(u - 0.55) * 6.5))) + H * (0.03 * Math.sin(u * 8 + t * 0.5) + 0.018 * Math.sin(u * 21 - t * 0.8) + 0.01 * Math.sin(u * 43 + t * 1.2));
        };
        const paint = (dots: number[], fill: string) => {
            if (!dots.length) return;
            ctx.fillStyle = fill;
            ctx.beginPath();
            for (let i = 0; i < dots.length; i += 3) { ctx.moveTo(dots[i] + dots[i + 2], dots[i + 1]); ctx.arc(dots[i], dots[i + 1], dots[i + 2], 0, TAU); }
            ctx.fill();
        };
        const disc = (x: number, y: number, r: number, fill: string) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };

        const draw = (t: number) => {
            if (!W || !H) return;
            ctx.clearRect(0, 0, W, H);
            const band = Math.max(60, H * 0.09), cx = W / 2, cy = H * field.maskY, mw = W * field.maskW, mh = H * field.maskH;
            const endCol = Math.floor((W * field.endU) / GAP), ex = endCol * GAP + GAP / 2, ey = line(ex, t);
            blue.forEach(level => { level.length = 0; });
            ink.length = 0;
            for (let col = 0, x = GAP / 2; x < W; x += GAP, col++) {
                const lineY = line(x, t);
                for (let y = GAP / 2; y < H; y += GAP) {
                    if (col > endCol) { ink.push(x, y, 0.9); continue; }
                    const d = Math.abs(y - lineY);
                    let k = d < band ? (1 - d / band) ** 1.8 : 0;
                    if (field.shape === 'rise' && y > lineY) k = Math.max(k, 0.16 * (1 - (y - lineY) / (H * 0.55)));
                    const m = ((x - cx) / mw) ** 2 + ((y - cy) / mh) ** 2;
                    if (m < 1) k *= 0.15 + 0.85 * m;
                    const dm = Math.hypot(x - mx, y - my), boost = dm < 150 ? 1 - dm / 150 : 0;
                    if (k > 0.03 || boost > 0) blue[Math.min(LEVELS - 1, Math.floor(Math.max(k, boost * 0.5) * LEVELS))].push(x, y, 0.85 + k * 3.2 + boost * 1.5);
                    else ink.push(x, y, 0.9);
                }
            }
            paint(ink, 'rgba(39,24,126,.08)');
            blue.forEach((level, i) => paint(level, `rgba(117,139,253,${(0.35 + (0.65 * i) / (LEVELS - 1)).toFixed(2)})`));
            // The live end of the line, unless the headline mask covers it
            if (field.shape === 'sine' || ((ex - cx) / mw) ** 2 + ((ey - cy) / (mh * 1.6)) ** 2 < 1.3) return;
            if (!calm) {
                const p = (t % 2.2) / 2.2;
                ctx.strokeStyle = `rgba(95,119,245,${(0.55 * (1 - p)).toFixed(3)})`;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(ex, ey, 7 + p * 26, 0, TAU);
                ctx.stroke();
            }
            disc(ex, ey, 8, '#FFFFFF');
            disc(ex, ey, 5, '#5F77F5');
        };
        const resize = () => {
            const dpr = Math.min(2, devicePixelRatio || 1);
            W = cv.clientWidth; H = cv.clientHeight;
            cv.width = W * dpr; cv.height = H * dpr;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            if (calm) draw(0);
        };
        const loop = () => { raf = requestAnimationFrame(loop); if (visible) draw((performance.now() - start) / 1000); };
        const onMove = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; };

        const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
        const ro = new ResizeObserver(resize);
        io.observe(cv);
        ro.observe(cv);
        resize();
        if (!calm) { addEventListener('mousemove', onMove); loop(); }
        return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); removeEventListener('mousemove', onMove); };
    }, [field, still]);
    return <canvas ref={ref} aria-hidden="true" className={className} />;
}
