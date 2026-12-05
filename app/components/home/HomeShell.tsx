"use client";

import { useEffect, useState } from 'react';
import Builder from '@/components/builder/Builder';
import Landing from './Landing';

/** `/`: the landing page until a sentence is submitted, then the builder (same route). */
export default function HomeShell() {
    const [prompt, setPrompt] = useState<string | null>(null);
    useEffect(() => {
        // `?q=` (Remix this) or the prompt saved before an OAuth round trip goes straight to the builder
        const params = new URLSearchParams(location.search);
        const resumed = sessionStorage.getItem('plotline:resume');
        sessionStorage.removeItem('plotline:resume');
        const q = params.get('q') ?? (resumed ? sessionStorage.getItem('plotline:prompt') : null);
        if (q?.trim()) setPrompt(q.trim());
    }, []);
    return prompt === null ? <Landing onSubmit={setPrompt} /> : <Builder initialPrompt={prompt} onHome={() => setPrompt(null)} />;
}
