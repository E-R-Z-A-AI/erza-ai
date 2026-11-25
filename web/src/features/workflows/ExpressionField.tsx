import { useState } from 'react';
import { Details, INPUT, TEXTAREA } from '../../shared/ui.tsx';
import type { UpstreamValue } from './model.ts';

const SELECT = 'h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink';
const OPS: [string, string][] = [['==', 'is'], ['!=', 'is not'], ['>=', 'is at least'], ['<=', 'is at most'], ['>', 'is more than'], ['<', 'is less than']];
const COMPARE = /^(\S+) (==|!=|>=|<=|>|<) (.+)$/;
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/;

export interface Ref { ref: string; label: string }

export const refsOf = (upstream: UpstreamValue[], inputs: string[]): Ref[] => [
  ...upstream.map((u) => ({ ref: `state.${u.key}`, label: `${u.key} (from ${u.from})` })),
  ...inputs.map((k) => ({ ref: `inputs.${k}`, label: `${k} (an input)` })),
];

const literal = (op: string, text: string) => (['>=', '<=', '>', '<'].includes(op) && text.trim() !== '' && Number.isFinite(Number(text)) ? text.trim() : JSON.stringify(text));
const unquote = (s: string) => { const m = QUOTED.exec(s); return m ? (JSON.parse(s) as string) : s; };

// A condition the plain way first: a value, how to compare, what to compare with; the expression itself sits behind Advanced.
export function ExpressionField({ src, refs, onChange, readOnly, field }: { src: string; refs: Ref[]; onChange: (src: string) => void; readOnly: boolean; field: string }) {
  const parsed = COMPARE.exec(src);
  const [ref, setRef] = useState(parsed?.[1] ?? '');
  const [op, setOp] = useState(parsed?.[2] ?? '==');
  const [text, setText] = useState(parsed ? unquote(parsed[3]) : '');
  const apply = (r: string, o: string, t: string) => {
    if (r) onChange(`${r} ${o} ${literal(o, t)}`);
  };
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1.2fr]">
        <select aria-label="Value to check" className={SELECT} disabled={readOnly} value={ref} onChange={(e) => { setRef(e.target.value); apply(e.target.value, op, text); }}>
          <option value="">Choose a value…</option>
          {refs.map((r) => <option key={r.ref} value={r.ref}>{r.label}</option>)}
          {ref && !refs.some((r) => r.ref === ref) && <option value={ref}>{ref}</option>}
        </select>
        <select aria-label="How to compare" className={SELECT} disabled={readOnly} value={op} onChange={(e) => { setOp(e.target.value); apply(ref, e.target.value, text); }}>
          {OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input aria-label="Compare with" className={INPUT} disabled={readOnly} value={text} onChange={(e) => { setText(e.target.value); apply(ref, op, e.target.value); }} placeholder="good" />
      </div>

      <Details label="Advanced">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Expression
          <textarea data-field={field} rows={2} className={`${TEXTAREA} font-mono`} disabled={readOnly} value={src} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
        </label>
        <p className="text-note text-muted">Reads <code>state.name</code> for what earlier steps kept and <code>inputs.name</code> for what the run was started with.</p>
      </Details>
    </div>
  );
}
