// Spec + data -> SVG string -> PNG (Node only: resvg is a native addon). Same renderers as the browser, rasterised by resvg with the bundled Geist TTFs.
import path from 'node:path';
import type { ReactElement, ReactNode } from 'react';
import { Resvg } from '@resvg/resvg-js';
import type { ChartData, ChartSpec, Variant } from '@plotline/types';
import { CARD, EMBED, ICON, type Size } from '@/lib/charts/directions';
import { renderPlotlineSvg } from '@/lib/charts/plotline-svg';
import { PLOTLINE_VARIANTS, STYLES } from '@/lib/charts/styles';

export const SIZES: Record<string, Size> = { card: CARD, icon: ICON, embed: EMBED };

// Only the weights the styles draw with; resvg takes the nearest weight for anything else
const FONT_FILES = [
    'Geist-Regular', 'Geist-Medium', 'Geist-SemiBold', 'GeistMono-Regular', 'GeistMono-Medium',
    'Newsreader-Regular', 'Newsreader-Bold', 'Newsreader-Italic', 'IBMPlexSans-Regular', 'IBMPlexSans-SemiBold',
    'Archivo-Bold', 'Archivo-ExtraCondensedBlack', 'BricolageGrotesque-Bold', 'BricolageGrotesque-ExtraBold', 'Bangers-Regular', 'ComicNeue-Bold', 'SchibstedGrotesk-Regular', 'SchibstedGrotesk-Bold',
]
    .map(f => path.join(process.cwd(), 'assets', 'fonts', `${f}.ttf`));

// Next forbids react-dom/server in route code. The renderers only emit plain SVG elements, so serialise them directly.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CAMEL_ATTRS = new Set(['viewBox', 'gradientUnits', 'patternUnits', 'patternTransform']);
const kebab = (k: string) => CAMEL_ATTRS.has(k) ? k : k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
function toXml(n: ReactNode): string {
    if (n == null || typeof n === 'boolean') return '';
    if (typeof n === 'string' || typeof n === 'number') return esc(String(n));
    if (Array.isArray(n)) return n.map(toXml).join('');
    const { type, props } = n as ReactElement<Record<string, unknown>>;
    const { children, style, ...rest } = props;
    const attrs = Object.entries(rest).filter(([, v]) => v != null).map(([k, v]) => ` ${kebab(k)}="${esc(String(v))}"`).join('');
    const css = Object.entries((style ?? {}) as Record<string, unknown>).filter(([, v]) => v != null).map(([k, v]) => `${kebab(k)}:${v}`).join(';');
    return `<${type as string}${attrs}${css ? ` style="${esc(css)}"` : ''}>${toXml(children as ReactNode)}</${type as string}>`;
}

/** Saved charts keep the card renderer they always had; the newer styles (and any explicit `style`) go through the registry. */
export function renderSvg(spec: ChartSpec, data: ChartData, size: Size, style?: Variant): string {
    const variant = style ?? spec.variant, sized = { ...size, static: true };
    return toXml(style || !PLOTLINE_VARIANTS.has(variant) ? STYLES[variant](spec, data, sized).svg() : renderPlotlineSvg(spec, data, sized));
}

export function renderPng(svg: string): Uint8Array {
    const font = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Geist', sansSerifFamily: 'Geist', monospaceFamily: 'Geist Mono' };
    return new Resvg(svg, { font }).render().asPng();
}
