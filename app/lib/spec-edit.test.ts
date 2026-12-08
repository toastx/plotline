import { expect, test } from 'vitest';
import type { ChartSpec } from '@plotline/types';
import { dataKey, noteIndices } from './spec-edit.ts';

const spec: ChartSpec = { v: 1, variant: 'heat', title: 't', series: [], range: { from: '2026-09-01T00:00:00Z', to: null }, annotations: [], theme: { mode: 'dark', accent: '#4ADE80' }, aspect: '16:9' };

test('cosmetic edits never change the data key, so they never refetch', () => {
    const key = dataKey(spec);
    expect(dataKey({ ...spec, aside: 'note', aspect: '1:1', title: 'other', variant: 'report' })).toBe(key);
    expect(dataKey({ ...spec, range: { ...spec.range, from: '2026-09-02T00:00:00Z' } })).not.toBe(key);
});

test('a clicked pill maps back to the nearest annotation with its text, each used once', () => {
    const at = (h: number) => `2026-10-12T${String(h).padStart(2, '0')}:00:00Z`, t = (h: number) => Date.parse(at(h)) / 1000;
    const s = { ...spec, annotations: [{ at: at(2), label: 'Listing' }, { at: at(20), label: 'Listing' }, { at: at(9), label: 'Burn' }] };
    expect(noteIndices(s, [{ label: 'Listing', t: t(19) }, { label: 'Listing', t: t(3) }, { label: 'Burn', t: t(9) }])).toEqual([1, 0, 2]);
    expect(noteIndices(s, [{ label: 'Gone', t: t(1) }])).toEqual([]);
});
