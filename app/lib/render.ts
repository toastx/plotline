// Spec + data -> SVG string -> PNG (Node only: resvg is a native addon). Same renderers as the browser, rasterised by resvg with the bundled Geist TTFs.
import path from 'node:path';
import type { ReactElement, ReactNode } from 'react';
import { Resvg } from '@resvg/resvg-js';
import type { ChartData, ChartSpec } from '@plotline/types';
import { renderPlotlineSvg, type Size } from '@/lib/charts/plotline-svg';

export const SIZES: Record<string, Size> = { card: { W: 1200, k: 1.55, card: true }, icon: { W: 600, k: 1, card: true }, embed: { W: 800, k: 1 } };

// Plus Jakarta Sans, the card's face (regular, medium; the Tabular family has tabular digits, which resvg cannot ask for), and Geist Mono. Only the weights the styles draw with; resvg takes the nearest weight for anything else
const FONT_FILES = ['PlusJakartaSans-Regular', 'PlusJakartaSans-Medium', 'PlusJakartaSans-SemiBold', 'PlusJakartaSansTabular-Regular', 'PlusJakartaSansTabular-Medium', 'GeistMono-Regular', 'GeistMono-Medium']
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

export const renderSvg = (spec: ChartSpec, data: ChartData, size: Size): string => toXml(renderPlotlineSvg(spec, data, { ...size, static: true }));

const LOGO_HOST = /^https:\/\/([\w-]+\.)*(coingecko|geckoterminal)\.com\//;
/** resvg loads no URLs: the token logos (`<image href="https://...">`, from CoinGecko only) are fetched and inlined as data URIs; one that cannot be loaded is left empty. */
export async function inlineImages(svg: string): Promise<string> {
    const urls = [...new Set([...svg.matchAll(/href="(https:[^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&')))].filter(u => LOGO_HOST.test(u));
    const data = new Map(await Promise.all(urls.map(async (u): Promise<[string, string]> => {
        try {
            const r = await fetch(u, { signal: AbortSignal.timeout(3000) });
            return [u, r.ok ? `data:${r.headers.get('content-type') ?? 'image/png'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}` : ''];
        } catch { return [u, '']; }
    })));
    return svg.replace(/href="(https:[^"]+)"/g, (whole, u: string) => { const d = data.get(u.replace(/&amp;/g, '&')); return d === undefined ? whole : `href="${d}"`; });
}

export function renderPng(svg: string): Uint8Array {
    const font = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Plus Jakarta Sans', sansSerifFamily: 'Plus Jakarta Sans', monospaceFamily: 'Geist Mono' };
    return new Resvg(svg, { font }).render().asPng();
}
