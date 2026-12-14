"use client";

import { Calendar } from 'lucide-react';
import { fmtDay } from '@/lib/charts/model';
import type { ChartSpec } from '@plotline/types';
import { SegmentedControl } from '@/components/ui/forms';
import { useDismiss } from '@/components/ui/overlays';
import { PRESET_DAYS, daysAgo, fitRange, presetOf, rangeLabel, type PresetKey } from '@/lib/spec-edit';
import { RangeMenu, type Edit, type OpenKey } from './SpecChips';

// The control offers the four quick presets; every other range (2 years, custom dates) shows as the last segment
const QUICK: { key: PresetKey; label: string }[] = [{ key: '7D', label: '7D' }, { key: '30D', label: '1M' }, { key: '90D', label: '3M' }, { key: '1Y', label: '1Y' }];
type Pick = PresetKey | 'custom';

/** The spec's date range as a segmented control for the top right of the chart card. The last segment (the current range when it is not a preset) opens the full range picker. */
export default function RangeControl({ spec, edit, open, setOpen }: { spec: ChartSpec; edit: Edit; open: OpenKey; setOpen: (k: OpenKey) => void }) {
    const ref = useDismiss<HTMLDivElement>(open === 'rangeTop', () => setOpen(null));
    const preset = presetOf(spec.range);
    const value: Pick = QUICK.some(q => q.key === preset) && preset ? preset : 'custom';
    const choose = (p: Pick) => {
        if (p === 'custom') { setOpen('rangeTop'); return; }
        setOpen(null);
        edit(s => ({ ...s, range: fitRange({ from: daysAgo(PRESET_DAYS[p]), to: null }, 'to') }));
    };
    return (
        // The chart card is dark or light with the chart, so the control takes its theme
        <div ref={ref} className="bld-range-ctl" data-theme={spec.theme.mode} style={{ position: 'relative' }}>
            <SegmentedControl<Pick> size="sm" value={value} onChange={choose} options={[...QUICK.map(q => ({ value: q.key, label: q.label })), { value: 'custom', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calendar size={14} />{value === 'custom' ? rangeLabel(spec.range, fmtDay) : 'Custom'}</span> }]} />
            {open === 'rangeTop' && <div style={{ position: 'absolute', top: 40, right: 0, zIndex: 20 }}><RangeMenu spec={spec} edit={edit} onClose={() => setOpen(null)} /></div>}
        </div>
    );
}
