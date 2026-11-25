import { Save } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button, INPUT } from '../../shared/ui.tsx';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}{children}
      {hint && <span className="font-normal text-faint">{hint}</span>}
    </label>
  );
}

export function NameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Name it" hint="How it shows in the agent list and when you start a chat.">
      <input className={`bidi ${INPUT} max-w-md`} dir="auto" value={value} onChange={(e) => onChange(e.target.value)} required />
    </Field>
  );
}

export function SaveRow({ busy, disabled, onSave, note }: { busy: boolean; disabled: boolean; onSave: () => void; note: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button tone="primary" icon={Save} busy={busy} disabled={disabled} onClick={onSave} aria-describedby={id}>Save agent</Button>
      <p id={id} className="min-w-0 flex-1 text-note text-muted">{note}</p>
    </div>
  );
}
