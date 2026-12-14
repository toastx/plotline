import { beforeEach, describe, expect, test } from 'vitest';
import { SHARE_APPS, readShareAppCounts, recordShareApp, splitShareApps } from './share-apps';

const store = new Map<string, string>();
const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
};

beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'window', { value: { localStorage: mockLocalStorage }, configurable: true });
});

describe('per-user share-apps store', () => {
    test('tracks counts independently per user', () => {
        recordShareApp('user-a', 'telegram');
        recordShareApp('user-a', 'telegram');
        recordShareApp('user-b', 'discord');

        expect(readShareAppCounts('user-a')).toEqual({ telegram: 2 });
        expect(readShareAppCounts('user-b')).toEqual({ discord: 1 });
        expect(readShareAppCounts('user-c')).toEqual({});
    });

    test('splits frequent apps in descending frequency order, capped at 4', () => {
        recordShareApp('user-a', 'discord');
        recordShareApp('user-a', 'telegram');
        recordShareApp('user-a', 'telegram');
        recordShareApp('user-a', 'reddit');
        recordShareApp('user-a', 'reddit');
        recordShareApp('user-a', 'reddit');
        recordShareApp('user-a', 'substack');
        recordShareApp('user-a', 'obsidian');

        const { frequent, rest } = splitShareApps(readShareAppCounts('user-a'));
        expect(frequent.map(a => a.id)).toEqual(['reddit', 'telegram', 'substack', 'discord']);
        expect(rest.map(a => a.id)).not.toContain('reddit');
        expect(frequent.length + rest.length).toBe(SHARE_APPS.length);
    });

    test('returns empty frequent list for a new user', () => {
        const { frequent, rest } = splitShareApps(readShareAppCounts('fresh-user'));
        expect(frequent).toEqual([]);
        expect(rest).toHaveLength(SHARE_APPS.length);
    });
});
