/** Per-user store of frequently shared apps, persisted in localStorage by userId. */

export type ShareAppId =
    | 'x'
    | 'substack'
    | 'ghost'
    | 'beehiiv'
    | 'notion'
    | 'discord'
    | 'telegram'
    | 'medium'
    | 'github'
    | 'obsidian'
    | 'reddit'
    | 'farcaster';

export type ShareAppCounts = Partial<Record<ShareAppId, number>>;

export type ShareContext = { link: string; png: string; title: string };

export type ShareAppTarget =
    | { kind: 'url'; buildUrl: (c: ShareContext) => string }
    | { kind: 'copy'; buildText: (c: ShareContext) => string };

export type ShareApp = {
    id: ShareAppId;
    label: string;
    iconSlug?: string;
    target: ShareAppTarget;
};

const md = ({ link, png, title }: ShareContext) => `[![${title.replace(/[[\]]/g, '')}](${png})](${link})`;
const embed = ({ link }: ShareContext) => {
    const u = new URL(link);
    const id = u.pathname.split('/').filter(Boolean).pop() ?? '';
    return `<iframe src="${u.origin}/e/${id}" width="100%" height="420" style="border:0" loading="lazy"></iframe>`;
};

/** The 12 supported platforms from the home section (sections.tsx). */
export const SHARE_APPS: readonly ShareApp[] = [
    { id: 'x', label: 'X', iconSlug: 'x', target: { kind: 'url', buildUrl: ({ link, title }) => `https://x.com/intent/post?text=${encodeURIComponent(title)}&url=${encodeURIComponent(link)}` } },
    { id: 'substack', label: 'Substack', iconSlug: 'substack', target: { kind: 'copy', buildText: ({ png }) => png } },
    { id: 'ghost', label: 'Ghost', iconSlug: 'ghost', target: { kind: 'copy', buildText: embed } },
    { id: 'beehiiv', label: 'beehiiv', target: { kind: 'copy', buildText: embed } },
    { id: 'notion', label: 'Notion', iconSlug: 'notion', target: { kind: 'copy', buildText: ({ link }) => link } },
    { id: 'discord', label: 'Discord', iconSlug: 'discord', target: { kind: 'copy', buildText: ({ link, title }) => `${title}\n${link}` } },
    { id: 'telegram', label: 'Telegram', iconSlug: 'telegram', target: { kind: 'url', buildUrl: ({ link, title }) => `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(title)}` } },
    { id: 'medium', label: 'Medium', iconSlug: 'medium', target: { kind: 'copy', buildText: ({ link }) => link } },
    { id: 'github', label: 'GitHub', iconSlug: 'github', target: { kind: 'copy', buildText: md } },
    { id: 'obsidian', label: 'Obsidian', iconSlug: 'obsidian', target: { kind: 'copy', buildText: md } },
    { id: 'reddit', label: 'Reddit', iconSlug: 'reddit', target: { kind: 'url', buildUrl: ({ link, title }) => `https://www.reddit.com/submit?url=${encodeURIComponent(link)}&title=${encodeURIComponent(title)}` } },
    { id: 'farcaster', label: 'Farcaster', iconSlug: 'farcaster', target: { kind: 'url', buildUrl: ({ link, title }) => `https://warpcast.com/~/compose?text=${encodeURIComponent(title)}&embeds[]=${encodeURIComponent(link)}` } },
];

const storageKey = (userId: string) => `plotline:share-apps:${userId || 'anon'}`;

export function readShareAppCounts(userId: string): ShareAppCounts {
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.localStorage.getItem(storageKey(userId));
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        return typeof parsed === 'object' && parsed !== null ? (parsed as ShareAppCounts) : {};
    } catch {
        return {};
    }
}

export function recordShareApp(userId: string, appId: ShareAppId): ShareAppCounts {
    const next: ShareAppCounts = { ...readShareAppCounts(userId) };
    next[appId] = (next[appId] ?? 0) + 1;
    if (typeof window !== 'undefined') {
        try { window.localStorage.setItem(storageKey(userId), JSON.stringify(next)); } catch { /* ignore quota */ }
    }
    return next;
}

/** Splits apps into the user's frequently shared top apps (max 4) and the remaining apps. */
export function splitShareApps(counts: ShareAppCounts, apps: readonly ShareApp[] = SHARE_APPS): {
    frequent: ShareApp[];
    rest: ShareApp[];
} {
    const used = apps.filter(a => (counts[a.id] ?? 0) > 0);
    if (!used.length) return { frequent: [], rest: [...apps] };
    const frequent = [...used].sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0)).slice(0, 4);
    const freqIds = new Set(frequent.map(a => a.id));
    return { frequent, rest: apps.filter(a => !freqIds.has(a.id)) };
}
