// Mocked-fetch checks for the browser API client. Run with `npm test`.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.NEXT_PUBLIC_DEV_AUTH = '1';
process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
const { ApiFailure, createChart, previewChart, searchTokens } = await import('./client-api.ts');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const respond = (status: number, body: unknown) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch; };

test('sends the bearer token and JSON body, returns the parsed response', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    globalThis.fetch = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response('{"spec":1}', { status: 200 }); }) as typeof fetch;
    assert.deepEqual(await previewChart({ prompt: 'x' }), { spec: 1 });
    assert.equal(seen?.url, 'http://api.test/v1/charts/preview');
    assert.equal((seen?.init.headers as Record<string, string>).Authorization, 'Bearer dev');
    assert.equal(seen?.init.body, '{"prompt":"x"}');
});

test('maps the API error shape, including token_not_found candidates', async () => {
    const candidates = [{ label: 'BONK', name: 'Bonk', kind: 'coin' }];
    respond(422, { error: { code: 'token_not_found', message: 'no match', req_id: 'r1', candidates, query: 'bonkk' } });
    await assert.rejects(previewChart({ prompt: 'x' }), (e: InstanceType<typeof ApiFailure>) =>
        e.status === 422 && e.code === 'token_not_found' && e.reqId === 'r1' && e.candidates?.length === 1 && e.query === 'bonkk');
});

test('a non-JSON error body still becomes a typed failure', async () => {
    globalThis.fetch = (async () => new Response('<html>', { status: 503, statusText: 'Service Unavailable' })) as typeof fetch;
    await assert.rejects(searchTokens('bonk'), (e: InstanceType<typeof ApiFailure>) => e.status === 503 && e.code === 'unknown');
});

test('transport failures become a network error, not a crash', async () => {
    globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    await assert.rejects(searchTokens('bonk'), (e: InstanceType<typeof ApiFailure>) => e.status === 0 && e.code === 'network');
});

test('a 401 on a sent token is retried once without it for preview, but not for chart creation', async () => {
    const seen: Array<Record<string, string>> = [];
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        seen.push(headers);
        return headers.Authorization ? new Response('{"error":{"code":"unauthorized","message":"expired"}}', { status: 401 }) : new Response('{"spec":1}', { status: 200 });
    }) as typeof fetch;
    assert.deepEqual(await previewChart({ prompt: 'x' }), { spec: 1 });
    assert.deepEqual(seen.map(h => 'Authorization' in h), [true, false]);
    seen.length = 0;
    await assert.rejects(createChart({ spec: {} as never, call: true }), (e: InstanceType<typeof ApiFailure>) => e.status === 401);
    assert.equal(seen.length, 1);
});

test('rate_limited and quota_exceeded carry retry_after, from the body or else the Retry-After header', async () => {
    respond(429, { error: { code: 'rate_limited', message: 'slow down', retry_after: 17 } });
    await assert.rejects(previewChart({ prompt: 'x' }), (e: InstanceType<typeof ApiFailure>) => e.code === 'rate_limited' && e.retryAfter === 17);
    globalThis.fetch = (async () => new Response('{"error":{"code":"quota_exceeded","message":"daily"}}', { status: 429, headers: { 'Retry-After': '3600' } })) as typeof fetch;
    await assert.rejects(createChart({ spec: {} as never, call: true }), (e: InstanceType<typeof ApiFailure>) => e.code === 'quota_exceeded' && e.retryAfter === 3600);
});
