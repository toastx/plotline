"use client";

import { useState } from 'react';
import type { CreateChartResponse } from '@plotline/types';
import { fmtPrice } from '@/lib/charts/model';

/** `called`: the chart has a called anchor (via Call it, or a spec with anchor.kind = called). */
export type Created = CreateChartResponse & { called: boolean; title: string };

function CopyButton({ text }: { text: () => string }) {
    const [done, setDone] = useState(false);
    const copy = async () => {
        try { await navigator.clipboard.writeText(text()); } catch { return; }
        setDone(true);
        setTimeout(() => setDone(false), 1500);
    };
    return <button type="button" onClick={copy} className="w-16 shrink-0 rounded-lg border border-line py-1.5 text-xs font-medium hover:bg-field">{done ? 'Copied' : 'Copy'}</button>;
}

/** The share menu: one row per output, each with where it works (PLATFORMS.md). */
export default function SharePanel({ created }: { created: Created }) {
    const { id, url: link, title } = created;
    const origin = new URL(link).origin;
    const png = `${origin}/api/render/${id}?size=card`;
    // Receipts: a fresh `?s=` per copy is a new URL, so X crawls a new card instead of reusing the frozen one
    const receipts = () => `${link}?s=${Math.floor(Date.now() / 1000)}`;
    const rows: { label: string; where: string; value: string; copy?: () => string }[] = [
        { label: 'Link', where: 'X, Discord, Telegram, Farcaster, Substack', value: link },
        ...(created.called ? [{ label: 'Receipts', where: 'Quote-tweet your call to show the move since', value: `${link}?s=<now>`, copy: receipts }] : []),
        { label: 'Image', where: 'Substack, Medium, Obsidian, any editor', value: png },
        { label: 'Markdown', where: 'READMEs, docs, Obsidian', value: `[![${title.replace(/[[\]]/g, '')}](${png})](${link})` },
        { label: 'Embed', where: 'Ghost, beehiiv, WordPress, Notion', value: `<iframe src="${origin}/e/${id}" width="100%" height="420" style="border:0" loading="lazy"></iframe>` },
    ];
    const post = `https://x.com/intent/post?text=${encodeURIComponent(created.called ? `Called: ${title}` : title)}&url=${encodeURIComponent(link)}`;

    return (
        <section className="rounded-2xl border border-line bg-panel p-5" aria-label="Share">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-medium tracking-tight">{created.called ? 'Called. Share the receipt.' : 'Link ready'}</h2>
                {created.called && created.anchor_price !== null && <span className="text-sm text-muted">Called at <span className="font-medium text-ink">{fmtPrice(created.anchor_price)}</span></span>}
            </div>
            <ul className="mt-3 flex flex-col divide-y divide-line">
                {rows.map(r => (
                    <li key={r.label} className="flex items-center gap-3 py-2.5">
                        <div className="w-24 shrink-0">
                            <div className="text-sm font-medium">{r.label}</div>
                            <div className="text-[11px] leading-tight text-muted">{r.where}</div>
                        </div>
                        <code className="min-w-0 flex-1 truncate rounded-lg bg-field px-3 py-2 font-mono text-xs" title={r.value}>{r.value}</code>
                        <CopyButton text={r.copy ?? (() => r.value)} />
                    </li>
                ))}
            </ul>
            <div className="mt-3 flex gap-2">
                <a href={post} target="_blank" rel="noopener noreferrer" className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper hover:opacity-85">Post on X</a>
                <a href={`/c/${id}`} target="_blank" rel="noopener noreferrer" className="rounded-full border border-line px-5 py-2.5 text-sm font-medium hover:bg-field">Open page</a>
            </div>
        </section>
    );
}
