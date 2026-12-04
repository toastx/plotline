"use client";

import { useEffect, useState } from 'react';
import type { ChartListItem } from '@plotline/types';
import { ApiFailure, isAbort, listCharts } from '@/lib/client-api';

/** Drawer with the signed-in user's charts, newest first, loaded 20 at a time. */
export default function MyCharts({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [items, setItems] = useState<ChartListItem[]>([]);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = (from: string | null, signal?: AbortSignal) => {
        setLoading(true);
        setError(null);
        listCharts(from, signal)
            .then(r => { setItems(prev => (from ? [...prev, ...r.charts] : r.charts)); setCursor(r.next_cursor); setLoading(false); })
            .catch(e => { if (isAbort(e)) return; setError(e instanceof ApiFailure ? e.message : 'Could not load your charts'); setLoading(false); });
    };
    // Reload from the top every time the drawer opens so a chart just created shows up
    useEffect(() => {
        if (!open) return;
        const ac = new AbortController();
        load(null, ac.signal);
        return () => ac.abort();
    }, [open]);
    useEffect(() => {
        if (!open) return;
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', esc);
        return () => document.removeEventListener('keydown', esc);
    }, [open, onClose]);

    if (!open) return null;
    return (
        <div className="fixed inset-0 z-30 flex justify-end bg-ink/20" onMouseDown={e => e.target === e.currentTarget && onClose()}>
            <aside role="dialog" aria-label="My charts" className="flex h-full w-full max-w-sm flex-col border-l border-line bg-panel">
                <div className="flex items-center justify-between border-b border-line px-5 py-4">
                    <h2 className="text-base font-medium tracking-tight">My charts</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="px-2 text-lg text-muted hover:text-ink">×</button>
                </div>
                <ul className="flex-1 overflow-auto">
                    {items.map(c => (
                        <li key={c.id} className="border-b border-line">
                            <a href={`/c/${c.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-field">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={`/api/render/${c.id}?size=icon`} alt="" width={56} height={56} loading="lazy" className="size-14 shrink-0 rounded-lg border border-line bg-field" />
                                <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium">{c.title}</span>
                                    <span className="block font-mono text-[11px] text-muted">{c.variant} · {c.created_at.slice(0, 10)}</span>
                                </span>
                            </a>
                        </li>
                    ))}
                    {!loading && !error && items.length === 0 && <li className="px-5 py-8 text-sm text-muted">No charts yet. Create one and it shows up here.</li>}
                    {error && <li className="px-5 py-4 text-sm text-bad">{error}</li>}
                    {loading && <li className="px-5 py-4 text-sm text-muted">Loading</li>}
                    {cursor && !loading && (
                        <li className="p-4"><button type="button" onClick={() => load(cursor)} className="w-full rounded-xl border border-line py-2 text-sm font-medium hover:bg-field">Load more</button></li>
                    )}
                </ul>
            </aside>
        </div>
    );
}
