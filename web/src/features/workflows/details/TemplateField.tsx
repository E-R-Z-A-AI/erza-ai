import { useRef, useState } from 'react';
import { settings } from '../../../shared/settings.ts';
import { INPUT, TEXTAREA } from '../../../shared/ui.tsx';
import { useInsertTarget } from './insertTarget.ts';
import { ModeToggle } from './ModeToggle.tsx';
import { isTemplate, render, slot } from './templateText.ts';
import { insertAt, show, type PickValue, type RunData } from './valuePicker.ts';

// Plain text that may hold {{ value }} slots: a toggle shows the values a slot can read and writes one where the caret is.
export function TemplateField({ id, field, label, value, onChange, picks, run, readOnly, multiline }: {
  id: string; field: string; label: string; value: string; onChange: (text: string) => void; picks: PickValue[]; run: RunData | null; readOnly: boolean; multiline: boolean;
}) {
  const [chosen, setTemplate] = useState(false);
  const template = chosen || isTemplate(value);
  const el = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const target = useInsertTarget();
  const insert = (ref: string) => {
    const node = el.current;
    const { value: now, onChange: send } = latest.current;
    const at = insertAt(now, node?.selectionStart ?? now.length, node?.selectionEnd ?? now.length, slot(ref));
    send(at.next);
    requestAnimationFrame(() => { node?.focus(); node?.setSelectionRange(at.caret, at.caret); });
  };
  const text = render(value, run);
  const shared = { id, 'data-field': field, disabled: readOnly, value, dir: 'auto' as const, onFocus: () => target.register(template ? insert : null), onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  return (
    <div className="space-y-2">
      <ModeToggle label={`${label}: fixed or template`} words={['Fixed', 'Template']} on={template} disabled={readOnly} onChange={setTemplate} />
      {multiline ? <textarea ref={el} rows={5} className={TEXTAREA} {...shared} /> : <input ref={el} autoComplete="off" className={INPUT} {...shared} />}
      {template && picks.length > 0 && !readOnly && (
        <div role="group" aria-label="Insert a value" className="flex flex-wrap gap-1">
          {picks.map((p) => (
            <button key={p.ref} type="button" data-pick={p.ref} title={p.from ? `${p.type}, from ${p.from}` : `${p.type}, a run input`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(p.ref)}
              className="h-6 rounded-full border border-rule-strong bg-paper px-2 font-mono text-note text-ink hover:border-live hover:text-live">{p.ref}</button>
          ))}
        </div>
      )}
      {template && <p data-preview className="min-h-5 break-words text-note text-muted" aria-live="polite">{text === null ? 'Run the test to see the finished text.' : <><span className="text-faint">Preview </span><span className="text-ink">{show(text, settings.builderPreviewChars)}</span></>}</p>}
    </div>
  );
}
