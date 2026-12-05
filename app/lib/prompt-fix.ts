// Pure helpers for messy input: typo candidates, swapping a name inside a sentence, and the 3-token cap.

const collapse = (s: string, min: number) => s.replace(new RegExp(`(.)\\1{${min - 1},}`, 'g'), '$1');

/** Spellings worth searching when the API did not know `q` ("bonkkk" -> "bonk"), best first, `q` itself excluded. */
export function typoVariants(q: string): string[] {
    const base = q.trim().replace(/^\$/, ''), out = new Set<string>();
    const add = (v: string) => { if (v.length >= 2 && v.toLowerCase() !== base.toLowerCase()) out.add(v); };
    add(collapse(base, 3));
    add(collapse(base, 2));
    for (let n = base.length - 1; n >= 3; n--) add(base.slice(0, n));
    return [...out];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Replace the first whole-word occurrence of `name` (with an optional `$`) by `replacement`, case-insensitively. */
export const replaceName = (prompt: string, name: string, replacement: string) => prompt.replace(new RegExp(`\\$?\\b${esc(name)}\\b`, 'i'), replacement);

const STOP = new Set(['VS', 'AND', 'THE', 'SINCE', 'OVER', 'LAST', 'FROM', 'MARK', 'DARK', 'LIGHT', 'DAYS', 'WEEK', 'WEEKS', 'MONTH', 'MONTHS', 'YEAR', 'YEARS', 'TO', 'IN', 'OF']);
const TOKEN = /\$[A-Za-z0-9]{2,12}\b|\b[1-9A-HJ-NP-Za-km-z]{32,44}\b|\b[A-Z][A-Z0-9]{1,9}\b/g;

/** Token-like words in a sentence: `$TICKERS`, ALLCAPS words and mint addresses. */
export function tokensIn(prompt: string): { text: string; index: number }[] {
    return [...prompt.matchAll(TOKEN)].filter(m => !STOP.has(m[0].toUpperCase())).map(m => ({ text: m[0], index: m.index ?? 0 }));
}

/** Drop tokens past `max` from the sentence (with the "vs"/"and"/"," before each) and return them. */
export function limitTokens(prompt: string, max: number): { prompt: string; extras: string[] } {
    const found = tokensIn(prompt);
    if (found.length <= max) return { prompt, extras: [] };
    let out = prompt;
    for (const t of found.slice(max).reverse()) {
        const before = out.slice(0, t.index).replace(/\s*(?:vs\.?|versus|and|&|,)\s*$/i, '');
        out = before + out.slice(t.index + t.text.length);
    }
    return { prompt: out.replace(/\s{2,}/g, ' ').trim(), extras: found.slice(max).map(t => t.text.replace(/^\$/, '')) };
}
