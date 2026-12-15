"use client";
// The chart's thesis (`spec.aside`, Markdown), beside the card in the slot the annotations drawer opens over. Rendered when not editing; focusing the Edit button (the Note chip does) or clicking it swaps in a textarea.
import { useRef, useState, type ComponentType } from 'react';
import { Bold, Italic, Link as LinkIcon, List, Pencil } from 'lucide-react';
import { Markdown } from '@/lib/markdown';
import { MAX_ASIDE } from '@/lib/spec-edit';

/** The id of the Edit button: the Note chip focuses it, which starts editing (the textarea takes the focus). */
export const THESIS_ID = 'pl-thesis';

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

export default function ThesisPanel({ value, onChange, locked }: { value: string; onChange: (v: string) => void; locked: boolean }) {
    const [editing, setEditing] = useState(false);
    const ta = useRef<HTMLTextAreaElement>(null);
    return (
        <section className="bld-thesis" aria-label="Thesis" inert={locked} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setEditing(false); }}>
            <header><h3>Thesis</h3><button id={THESIS_ID} type="button" hidden={editing} aria-label="Edit thesis" title="Edit thesis" onFocus={() => setEditing(true)}><Pencil size={14} /></button></header>
            {editing ? (
                <>
                    <div className="bld-thesis-tools" onMouseDown={e => e.preventDefault()}>
                        {TOOLS.map(t => (
                            <button key={t.label} type="button" aria-label={t.label} title={t.label}
                                onClick={() => { if (ta.current) { format(ta.current, t); onChange(ta.current.value); } }}>
                                <t.icon size={16} />
                            </button>
                        ))}
                    </div>
                    <textarea ref={ta} autoFocus aria-label="Thesis" placeholder="Why this chart matters. **Bold**, *italic*, - bullets and [links](https://…) work." maxLength={MAX_ASIDE} value={value} onChange={e => onChange(e.target.value)} />
                </>
            ) : (
                <div className="bld-thesis-view" onClick={e => { if (!(e.target as Element).closest('a')) setEditing(true); }}>
                    {value ? <Markdown source={value} /> : <span>Add a thesis</span>}
                </div>
            )}
        </section>
    );
}
