import type { ReactNode } from 'react';

// The thesis (`spec.aside`) is Markdown, but only this subset: **bold**, *italic*, `- ` bullet lines, [text](http(s) link). Everything else is plain text, and React escapes it.
export type Inline = { kind: 'text'; text: string } | { kind: 'strong' | 'em'; children: Inline[] } | { kind: 'link'; href: string; text: string };
export type Block = { kind: 'p'; inline: Inline[] } | { kind: 'ul'; items: Inline[][] };

const TOKEN = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
const BULLET = /^[-*] +/;

const httpUrl = (s: string) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };

function inline(s: string): Inline[] {
    const out: Inline[] = [];
    let at = 0;
    for (const m of s.matchAll(TOKEN)) {
        if (m.index > at) out.push({ kind: 'text', text: s.slice(at, m.index) });
        if (m[1] !== undefined) out.push({ kind: 'strong', children: inline(m[1]) });
        else if (m[2] !== undefined) out.push({ kind: 'em', children: inline(m[2]) });
        else out.push(httpUrl(m[4]) ? { kind: 'link', href: m[4], text: m[3] } : { kind: 'text', text: m[3] });   // a link to anything but http(s) is just its text
        at = m.index + m[0].length;
    }
    if (at < s.length) out.push({ kind: 'text', text: s.slice(at) });
    return out;
}

export function parseMarkdown(src: string): Block[] {
    const blocks: Block[] = [];
    for (const line of src.split('\n')) {
        const last = blocks[blocks.length - 1];
        if (BULLET.test(line)) {
            const item = inline(line.replace(BULLET, ''));
            if (last?.kind === 'ul') last.items.push(item); else blocks.push({ kind: 'ul', items: [item] });
        } else if (line.trim()) blocks.push({ kind: 'p', inline: inline(line) });
    }
    return blocks;
}

const flat = (xs: Inline[]): string => xs.map(x => (x.kind === 'text' ? x.text : x.kind === 'link' ? x.text : flat(x.children))).join('');

/** The thesis with its Markdown markers removed, for the PNG card: one line per paragraph, bullets as "• ". */
export const plainMarkdown = (src: string): string => parseMarkdown(src).flatMap(b => (b.kind === 'p' ? [flat(b.inline)] : b.items.map(i => `• ${flat(i)}`))).join('\n');

const inlines = (xs: Inline[]): ReactNode => xs.map((x, i) => {
    switch (x.kind) {
        case 'text': return x.text;
        case 'strong': return <strong key={i}>{inlines(x.children)}</strong>;
        case 'em': return <em key={i}>{inlines(x.children)}</em>;
        case 'link': return <a key={i} href={x.href} target="_blank" rel="noopener noreferrer nofollow">{x.text}</a>;
    }
});

export function Markdown({ source }: { source: string }) {
    return (
        <div className="pl-md">
            {parseMarkdown(source).map((b, i) => (b.kind === 'p'
                ? <p key={i}>{inlines(b.inline)}</p>
                : <ul key={i}>{b.items.map((item, j) => <li key={j}>{inlines(item)}</li>)}</ul>))}
        </div>
    );
}
