import Image from 'next/image';
import type { ThemeMode } from '@plotline/types';
import { logoVariant } from '@/lib/charts/coingecko-logo';

/** CoinGecko's attribution: "Data powered by" and the official mark in the theme's version. A link to coingecko.com when `target` is given. */
export default function CoingeckoCredit({ mode, target }: { mode: ThemeMode; target?: '_blank' | '_top' }) {
    const body = <>Data powered by<Image src={`/coingecko-${logoVariant(mode)}.svg`} alt="CoinGecko" width={73} height={16} loading="eager" unoptimized /></>;
    return target ? <a className="ui-credit" href="https://www.coingecko.com" target={target} rel="noopener">{body}</a> : <span className="ui-credit">{body}</span>;
}
