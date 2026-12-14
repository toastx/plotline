import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { COINGECKO_LOGO, logoVariant } from './coingecko-logo.ts';

test('the inlined CoinGecko logos are the files in public/, and the version follows the theme', () => {
    for (const k of ['dark', 'light'] as const) {
        const file = fs.readFileSync(new URL(`../../public/coingecko-${k}.svg`, import.meta.url));
        assert.equal(COINGECKO_LOGO[k], `data:image/svg+xml;base64,${file.toString('base64')}`);
    }
    assert.deepEqual((['dark', 'ink', 'light', 'orange'] as const).map(logoVariant), ['dark', 'dark', 'light', 'light']);
});
