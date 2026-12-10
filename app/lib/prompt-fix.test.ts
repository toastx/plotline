// Run with `npm test`.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { limitTokens, replaceName, tokensIn } from './prompt-fix.ts';

test('replaceName swaps one whole word, with or without a $', () => {
    assert.equal(replaceName('$bonkkk vs sollll since Oct 3', 'bonkkk', 'bonk'), 'bonk vs sollll since Oct 3');
    assert.equal(replaceName('bonkkk vs bonkkkk', 'bonkkk', 'X'), 'X vs bonkkkk');
});

test('tokens are tickers, $names and addresses, not sentence words', () => {
    assert.deepEqual(tokensIn('BONK vs WIF since Oct 3, dark').map(t => t.text), ['BONK', 'WIF']);
    assert.deepEqual(tokensIn('$bonk and DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263').map(t => t.text.slice(0, 5)), ['$bonk', 'DezXA']);
});

test('limitTokens keeps the first three and reports the rest', () => {
    assert.deepEqual(limitTokens('BONK vs WIF vs POPCAT vs JUP since Oct 3', 3), { prompt: 'BONK vs WIF vs POPCAT since Oct 3', extras: ['JUP'] });
    assert.deepEqual(limitTokens('BONK vs WIF', 3), { prompt: 'BONK vs WIF', extras: [] });
});

test('a forex pair is one token, so two pairs and BONK are not over the cap', () => {
    assert.deepEqual(tokensIn('EUR/USD vs JPYUSD vs BONK').map(t => t.text), ['EUR/USD', 'JPYUSD', 'BONK']);
    assert.deepEqual(limitTokens('EUR/USD vs GBP/USD vs BONK since Oct 3', 3), { prompt: 'EUR/USD vs GBP/USD vs BONK since Oct 3', extras: [] });
});
