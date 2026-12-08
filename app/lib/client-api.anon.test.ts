// Signed-out behaviour of the browser API client (no dev override, no Supabase env). Run with `npm test`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { ApiFailure } from './client-api.ts';

process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
const { createChart, previewChart, searchTokens } = await import('./client-api.ts');

test('signed out, preview and search send no Authorization header; chart creation asks for a session without calling the API', async () => {
    const seen: Array<Record<string, string>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: string, init: RequestInit) => { seen.push(init.headers as Record<string, string>); return new Response('{"results":[]}', { status: 200 }); }) as typeof fetch;
    try {
        await previewChart({ prompt: 'x' });
        await searchTokens('bonk');
        assert.deepEqual(seen.map(h => 'Authorization' in h), [false, false]);
        await assert.rejects(createChart({ spec: {} as never, call: true }), (e: ApiFailure) => e.status === 401 && e.code === 'unauthorized');
        assert.equal(seen.length, 2);
    } finally {
        globalThis.fetch = realFetch;
    }
});
