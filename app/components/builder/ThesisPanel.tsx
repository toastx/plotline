"use client";
// The chart's thesis (`spec.aside`, Markdown), edited inside the Thesis popover from the chip row.
import { useRef, type ComponentType } from 'react';
import { Bold, Italic, Link as LinkIcon, List } from 'lucide-react';
import { MAX_ASIDE } from '@/lib/spec-edit';

type Tool = { label: string; icon: ComponentType<{ size?: number }> } & ({ kind: 'wrap'; open: string; close: string; hint: string } | { kind: 'list' });
const TOOLS: Tool[] = [
    { label: 'Bold', icon: Bold, kind: 'wrap', open: '**', close: '**', hint: 'bold' },
    { label: 'Italic', icon: Italic, kind: 'wrap', open: '*', close: '*', hint: 'italic' },
    { label: 'Bulleted list', icon: List, kind: 'list' },
    { label: 'Link', icon: LinkIcon, kind: 'wrap', open: '[', close: '](https://)', hint: 'text' },
];

function format(ta: HTMLTextAreaElement, tool: Tool) {
    const { selectionStart: a, selectionEnd: z, value } = ta;
    if (tool.kind === 'list') {
        const from = value.lastIndexOf('\n', a - 1) + 1;
        ta.setRangeText(value.slice(from, z).replace(/^/gm, '- '), from, z, 'end');
    } else ta.setRangeText(tool.open + (value.slice(a, z) || tool.hint) + tool.close, a, z, 'select');
}

export default function ThesisPanel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
    const ta = useRef<HTMLTextAreaElement>(null);
    return (
        <div className="bld-thesis-ed">
            <div className="bld-thesis-tools" onMouseDown={e => e.preventDefault()}>
                {TOOLS.map(t => (
                    <button key={t.label} type="button" aria-label={t.label} title={t.label}
                        onClick={() => { if (ta.current) { format(ta.current, t); onChange(ta.current.value); } }}>
                        <t.icon size={15} />
                    </button>
                ))}
                <span style={{ marginLeft: 'auto', font: '400 12px/28px var(--font-mono)', color: 'var(--text-tertiary)' }}>{value.length}/{MAX_ASIDE}</span>
            </div>
            <textarea ref={ta} autoFocus aria-label="Thesis" placeholder="Why this chart matters. **Bold**, *italic*, - bullets and [links](https://…) work." maxLength={MAX_ASIDE} value={value} onChange={e => onChange(e.target.value)} />
        </div>
    );
}
