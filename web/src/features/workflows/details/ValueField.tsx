import { useRef, useState, type ReactNode } from 'react';
import { settings } from '../../../shared/settings.ts';
import { INPUT, TEXTAREA } from '../../../shared/ui.tsx';
import { ModeToggle } from './ModeToggle.tsx';
import { useInsertTarget } from './insertTarget.ts';
import { insertValue, preview, show, type PickValue, type RunData } from './valuePicker.ts';

type Computed = { lang: 'cel'; src: string };
const isComputed = (v: unknown): v is Computed => typeof v === 'object' && v !== null && typeof (v as Computed).src === 'string';
const QUOTED = /^"(?:[^"\\]|\\.)*"$/;
const literal = (src: string): string | null => { if (!QUOTED.test(src)) return null; try { return JSON.parse(src) as string; } catch { return null; } };

export interface ValueFieldProps {
  id: string;
  field: string;
  label: string;
  // 'either': the stored value is plain text or an expression. 'expression': always an expression, plain text is stored as a quoted literal.
  stored: 'either' | 'expression';
  value: unknown;
  onChange: (value: unknown) => void;
  picks: PickValue[];
  run: RunData | null;
  readOnly: boolean;
  // The plain side of an 'either' field, when text is not the best way to write it (a pick from a list).
  fixed?: (value: string, change: (v: string) => void) => ReactNode;
  expressionOnly?: boolean;
}

export function ValueField({ id, field, label, stored, value, onChange, picks, run, readOnly, fixed, expressionOnly }: ValueFieldProps) {
  const src = isComputed(value) ? value.src : '';
  const [expression, setExpression] = useState(expressionOnly || (stored === 'either' ? isComputed(value) : src !== '' && literal(src) === null));
  const area = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ src, onChange });
  latest.current = { src, onChange };
  const target = useInsertTarget();

  const write = (text: string) => onChange({ lang: 'cel', src: text });
  const insert = (text: string) => {
    const el = area.current;
    const { src: now, onChange: send } = latest.current;
    const at = insertValue(now, el?.selectionStart ?? now.length, el?.selectionEnd ?? now.length, text);
    send({ lang: 'cel', src: at.next });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at.caret, at.caret); });
  };
  const toggle = (next: boolean) => {
    if (next === expression) return;
    setExpression(next);
    if (stored === 'either') onChange(next ? { lang: 'cel', src: JSON.stringify(typeof value === 'string' ? value : '') } : (literal(src) ?? ''));
    else if (!next && literal(src) === null) write('""');
  };

  const result = expression ? preview(src, run) : null;
  const plain = stored === 'either' ? (typeof value === 'string' ? value : '') : (literal(src) ?? '');
  return (
    <div className="space-y-2">
      {!expressionOnly && <ModeToggle label={`${label}: fixed or expression`} words={['Fixed', 'Expression']} on={expression} disabled={readOnly} onChange={toggle} />}
      {expression ? (
        <>
          <textarea ref={area} id={id} data-field={field} rows={2} className={`${TEXTAREA} font-mono text-note`} disabled={readOnly} value={src} spellCheck={false} dir="ltr"
            onFocus={() => target.register(insert)} onChange={(e) => write(e.target.value)} />
          {picks.length > 0 && !readOnly && (
            <div role="group" aria-label="Insert a value" className="flex flex-wrap gap-1">
              {picks.map((p) => (
                <button key={p.ref} type="button" draggable data-pick={p.ref} title={p.from ? `${p.type}, from ${p.from}` : `${p.type}, a run input`}
                  onMouseDown={(e) => e.preventDefault()} onDragStart={(e) => { e.dataTransfer.setData('text/plain', p.ref); }} onClick={() => insert(p.ref)}
                  className="h-6 rounded-full border border-rule-strong bg-paper px-2 font-mono text-note text-ink hover:border-live hover:text-live">{p.ref}</button>
              ))}
            </div>
          )}
          <p data-preview className="min-h-5 break-words text-note text-muted" aria-live="polite">
            {result?.kind === 'value'
              ? <><span className="text-faint">Preview </span><span className="font-mono text-ink">{show(result.value, settings.builderPreviewChars)}</span></>
              : result?.why}
          </p>
        </>
      ) : fixed && stored === 'either' ? fixed(plain, (v) => onChange(v)) : (
        <input id={id} data-field={field} className={INPUT} dir="auto" disabled={readOnly} autoComplete="off" value={plain}
          onChange={(e) => (stored === 'either' ? onChange(e.target.value) : write(JSON.stringify(e.target.value)))} />
      )}
    </div>
  );
}
