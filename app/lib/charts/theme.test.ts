import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { ThemeMode } from '@plotline/types';
import { SERIES_BY_MODE } from './plotline.ts';
import { themeColors } from './plotline-svg.ts';

const MODES: ThemeMode[] = ['light', 'dark', 'ink', 'orange', 'classic'];
const css = fs.readFileSync(new URL('../../app/tokens.css', import.meta.url), 'utf8');
/** `--name: value` pairs of the block whose selector starts with `sel`, laid over `:root` (light) like the cascade does. */
const tokens = (mode: ThemeMode) => {
    const read = (sel: string) => Object.fromEntries([...(css.slice(css.indexOf(sel)).split('{')[1] ?? '').split('}')[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    return { ...read(':root {'), ...(mode === 'light' ? {} : read(`[data-theme="${mode}"]`)) };
};
const lum = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('the SVG palettes are the CSS tokens', () => {
    const map = { bg: '--bg-canvas', surface2: '--surface-2', surface3: '--surface-3', border: '--border-hairline', text: '--text-primary', secondary: '--text-secondary', tertiary: '--text-tertiary', pos: '--positive', neg: '--negative', accentInk: '--accent-ink', hl: '--accent-highlight', onHl: '--on-accent-highlight', fill: '--accent-fill' } as const;
    for (const mode of MODES) for (const [key, token] of Object.entries(map)) assert.equal(themeColors(mode)[key as keyof typeof map], tokens(mode)[token], `${mode} ${token}`);
});

test('text, signed numbers and the highlight pill are readable on every theme (4.5:1), series lines on ink and orange are visible (3:1)', () => {
    for (const mode of MODES) {
        const t = themeColors(mode);
        for (const k of ['text', 'secondary', 'tertiary', 'pos', 'neg'] as const) assert.ok(ratio(t[k], t.bg) >= 4.5, `${mode} ${k} on bg ${ratio(t[k], t.bg).toFixed(2)}`);
        for (const k of ['text', 'pos', 'neg'] as const) assert.ok(ratio(t[k], t.surface3) >= 4.5, `${mode} ${k} on pill ${ratio(t[k], t.surface3).toFixed(2)}`);
        for (const k of ['pos', 'neg'] as const) assert.ok(ratio(t.bg, t[k]) >= 4.5, `${mode} badge text on ${k}`);
        assert.ok(ratio(t.onHl, t.hl) >= 4.5, `${mode} pill text`);
        if (mode === 'ink' || mode === 'orange') for (const c of SERIES_BY_MODE[mode]) assert.ok(ratio(c, t.bg) >= 3, `${mode} series ${c} ${ratio(c, t.bg).toFixed(2)}`);
    }
});
