import { useEffect, useRef, type RefObject } from 'react';

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Gap between marquee cards, which `landing.css` also sets on `.h3-row`. */
const ROW_GAP = 16;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Runs `frame` at most once per animation frame on scroll and resize, once on mount and again after layout settles. */
export function useScrollFrame(frame: () => void, enabled = true) {
    const latest = useRef(frame);
    useEffect(() => { latest.current = frame; });
    useEffect(() => {
        if (!enabled) return;
        let raf = 0;
        const run = () => { raf ||= requestAnimationFrame(() => { raf = 0; latest.current(); }); };
        run();
        const settle = setTimeout(run, 600);
        addEventListener('scroll', run, { passive: true });
        addEventListener('resize', run);
        return () => { clearTimeout(settle); cancelAnimationFrame(raf); removeEventListener('scroll', run); removeEventListener('resize', run); };
    }, [enabled]);
}

/** Hides `[data-reveal]` elements that start below the fold and plays their CSS entrance when they scroll into view. */
export function useReveal(root: RefObject<HTMLElement | null>) {
    useEffect(() => {
        if (!root.current || prefersReducedMotion()) return;
        const io = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
            if (!isIntersecting || !(target instanceof HTMLElement)) return;
            io.unobserve(target);
            target.dataset.reveal = 'in';
        }), { threshold: 0.12 });
        root.current.querySelectorAll<HTMLElement>('[data-reveal]:not([data-reveal="in"])').forEach(el => {
            if (el.getBoundingClientRect().top <= innerHeight) return;
            // Siblings enter in a short stagger
            const rank = [...(el.parentElement?.children ?? [])].filter(c => c.hasAttribute('data-reveal')).indexOf(el);
            el.style.setProperty('--d', `${rank * 90}ms`);
            el.dataset.reveal = 'wait';
            io.observe(el);
        });
        return () => io.disconnect();
    }, [root]);
}

/** Eases wheel scrolling toward its target instead of jumping. */
export function useSmoothWheel(enabled: boolean) {
    useEffect(() => {
        if (!enabled || prefersReducedMotion()) return;
        let target = 0, current = 0, raf = 0;
        const step = () => {
            current += (target - current) * 0.12;
            const done = Math.abs(target - current) < 0.5;
            if (done) current = target;
            scrollTo(0, current);
            raf = done ? 0 : requestAnimationFrame(step);
        };
        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
            e.preventDefault();
            if (!raf) current = target = scrollY;
            const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
            target = Math.min(document.documentElement.scrollHeight - innerHeight, Math.max(0, target + e.deltaY * unit));
            raf ||= requestAnimationFrame(step);
        };
        addEventListener('wheel', onWheel, { passive: false });
        return () => { cancelAnimationFrame(raf); removeEventListener('wheel', onWheel); };
    }, [enabled]);
}

/** Counts the first number in `el`'s text up from zero. Returns a cancel that restores the final text. */
export function countUp(el: HTMLElement): () => void {
    const text = el.textContent ?? '';
    const found = /\d[\d,]*(\.\d+)?/.exec(text);
    if (!found) return () => undefined;
    const target = parseFloat(found[0].replace(/,/g, ''));
    const decimals = found[1] ? found[1].length - 1 : 0;
    const start = performance.now();
    let raf = 0;
    const frame = (now: number) => {
        const k = Math.min(1, (now - start) / 700);
        el.textContent = text.slice(0, found.index) + (target * (1 - (1 - k) ** 3)).toFixed(decimals) + text.slice(found.index + found[0].length);
        if (k < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); el.textContent = text; };
}

/**
 * Auto-drifting rows (`[data-drift]` inside `track`) with drag, inertia and arrow keys. Each row holds three identical
 * copies and wraps by one copy's width; odd rows run the opposite way.
 */
export function useDragMarquee(track: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const tr = track.current;
        if (!tr) return;
        const rows = [...tr.querySelectorAll<HTMLElement>('[data-drift]')];
        const drift = prefersReducedMotion() ? 0 : 0.4;
        let x = 0, velocity = 0, startX = 0, lastX = 0, lastT = 0, moved = 0, down = false, dragging = false, raf = 0;
        const tick = () => {
            raf = requestAnimationFrame(tick);
            if (!dragging) { x += velocity - drift; velocity = Math.abs(velocity * 0.975) < 0.01 ? 0 : velocity * 0.975; }
            rows.forEach((row, i) => {
                const period = (row.scrollWidth + ROW_GAP) / 3;
                const at = i % 2 ? -x : x;
                row.style.transform = `translate3d(${period > 0 ? (((at % period) - period) % period).toFixed(1) : 0}px,0,0)`;
            });
        };
        const onDown = (e: PointerEvent) => {
            if (e.button) return;
            down = true; dragging = false; moved = 0; velocity = 0;
            startX = lastX = e.clientX; lastT = performance.now();
        };
        const onMove = (e: PointerEvent) => {
            if (!down) return;
            if (!dragging && Math.abs(e.clientX - startX) > 5) { dragging = true; tr.setPointerCapture(e.pointerId); tr.style.cursor = 'grabbing'; }
            if (!dragging) return;
            const now = performance.now(), dx = e.clientX - lastX;
            x += dx; moved += Math.abs(dx);
            if (now > lastT) velocity = Math.max(-60, Math.min(60, (dx / (now - lastT)) * 22));
            lastX = e.clientX; lastT = now;
        };
        const onUp = () => { down = dragging = false; tr.style.cursor = ''; };
        const onClick = (e: MouseEvent) => { if (moved > 5) { e.stopPropagation(); e.preventDefault(); moved = 0; } };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            velocity = 0;
            x += (e.key === 'ArrowLeft' ? 1 : -1) * tr.clientWidth * 0.35;
        };
        tr.addEventListener('pointerdown', onDown);
        tr.addEventListener('pointermove', onMove);
        tr.addEventListener('pointerup', onUp);
        tr.addEventListener('pointercancel', onUp);
        tr.addEventListener('click', onClick, true);
        tr.addEventListener('keydown', onKey);
        tick();
        return () => {
            cancelAnimationFrame(raf);
            tr.removeEventListener('pointerdown', onDown);
            tr.removeEventListener('pointermove', onMove);
            tr.removeEventListener('pointerup', onUp);
            tr.removeEventListener('pointercancel', onUp);
            tr.removeEventListener('click', onClick, true);
            tr.removeEventListener('keydown', onKey);
        };
    }, [track]);
}
