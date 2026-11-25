import { Plus, X } from 'lucide-react';
import { Button, INPUT } from '../../shared/ui.tsx';

type Entry = string | number | boolean | null | { lang: 'cel'; src: string };
const isComputed = (v: Entry): v is { lang: 'cel'; src: string } => typeof v === 'object' && v !== null;
const show = (v: Entry) => (isComputed(v) ? v.src : v === null ? '' : String(v));

// Name and value rows; a value is typed text, or "from state" when it is read from an earlier step.
export function RecordField({ id, label, value, onChange, readOnly }: { id: string; label: string; value: Record<string, Entry>; onChange: (next: Record<string, Entry>) => void; readOnly: boolean }) {
  const rows = Object.entries(value);
  const replace = (i: number, name: string, v: Entry) => onChange(Object.fromEntries(rows.map((r, j) => (j === i ? [name, v] : r))));
  return (
    <div className="space-y-2" id={id}>
      {rows.map(([name, v], i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input aria-label={`${label} name ${i + 1}`} className={`${INPUT} w-32`} disabled={readOnly} value={name} onChange={(e) => replace(i, e.target.value, v)} />
          <input aria-label={`${label} value ${i + 1}`} className={`${INPUT} min-w-0 flex-1`} dir="auto" disabled={readOnly} value={show(v)} onChange={(e) => replace(i, name, isComputed(v) ? { lang: 'cel', src: e.target.value } : e.target.value)} />
          <label className="flex items-center gap-1 text-note text-muted"><input type="checkbox" disabled={readOnly} checked={isComputed(v)} onChange={(e) => replace(i, name, e.target.checked ? { lang: 'cel', src: show(v) || 'state.' } : show(v))} />From state</label>
          {!readOnly && <Button tone="quiet" aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(Object.fromEntries(rows.filter((_, j) => j !== i)))}><X aria-hidden className="size-4" /></Button>}
        </div>
      ))}
      {!readOnly && <Button icon={Plus} onClick={() => onChange({ ...value, [`name${rows.length + 1}`]: '' })}>Add</Button>}
    </div>
  );
}
