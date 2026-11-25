import { useState, type FormEvent, type ReactNode } from 'react';
import type { SettingView } from '../../../../contracts/api.ts';
import { Button, cx, INPUT, TEXTAREA } from '../../shared/ui.tsx';
import { described, shown } from './groups.ts';

// onSave: null goes back to the environment or default value. Throws to show why a value was refused.
export type SaveSetting = (value: string | null) => Promise<void>;

export function ValueEditor({ setting: s, onSave, id, multiline }: { setting: SettingView; onSave: SaveSetting; id: string; multiline?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (value: string | null) => {
    setBusy(true); setError(null);
    try { await onSave(value); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const current = s.value ?? s.defaultValue;
  const errorLine = error && <p id={`${id}-error`} role="alert" className="bidi mt-1 text-meta text-bad" dir="auto">{error}</p>;
  const errorId = error ? `${id}-error` : undefined;

  if (s.options.length) {
    const listed = s.options.some((o) => o.value === current);
    return (
      <div className="min-w-0">
        <select id={id} value={listed ? current ?? '' : ''} disabled={busy} aria-describedby={errorId}
          onChange={(e) => void run(e.target.value === '' ? null : e.target.value)}
          className="h-9 w-full min-w-0 rounded-box border border-field bg-paper px-2.5 text-body text-ink disabled:opacity-60 md:w-[22rem]">
          {!listed && <option value="">{s.defaultValue ? described(s.defaultValue) : 'Default'}</option>}
          {s.options.map((o) => <option key={o.value} value={o.value}>{o.label}{o.dangerous ? ' (no approvals)' : ''}</option>)}
        </select>
        {errorLine}
      </div>
    );
  }

  if (s.kind === 'flag') {
    return (
      <div>
        <label className="inline-flex h-9 items-center gap-2 text-body text-ink">
          <input id={id} type="checkbox" className="size-4" checked={current === '1'} disabled={busy} aria-describedby={errorId}
            onChange={(e) => void run(e.target.checked ? '1' : '0')} />
          {current === '1' ? 'On' : 'Off'}
        </label>
        {errorLine}
      </div>
    );
  }

  return <TypedValue key={current ?? ''} multiline={multiline} setting={s} id={id} busy={busy} run={run} errorLine={errorLine} errorId={errorId} />;
}

function TypedValue({ setting: s, id, busy, run, errorLine, errorId, multiline }: {
  multiline?: boolean; setting: SettingView; id: string; busy: boolean; run: (v: string | null) => Promise<void>; errorLine: ReactNode; errorId?: string;
}) {
  const numeric = s.kind === 'int' || s.kind === 'number';
  const per = s.plain?.per ?? 1;
  const start = s.value ?? s.defaultValue;
  const initial = start === null ? '' : numeric && per !== 1 ? shown(s, start) : start;
  const [draft, setDraft] = useState(initial);
  const [local, setLocal] = useState<string | null>(null);
  const changed = draft.trim() !== initial;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    const text = draft.trim();
    if (numeric) {
      const n = Number(text);
      if (!text || !Number.isFinite(n)) { setLocal('Enter a number.'); return; }
      const raw = n * per;
      setLocal(null);
      void run(String(s.kind === 'int' ? Math.round(raw) : raw));
      return;
    }
    setLocal(null);
    void run(text);
  };
  return (
    <form onSubmit={submit} className="min-w-0">
      <div className={cx('flex gap-2', multiline ? 'flex-col items-stretch' : 'items-center')}>
        {multiline && <textarea id={id} value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} dir="auto" aria-describedby={errorId ?? (local ? `${id}-local` : undefined)} className={TEXTAREA} />}
        {!multiline && <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} inputMode={numeric ? 'decimal' : undefined} dir="auto"
          placeholder={start === null ? shown(s, null) : undefined} aria-describedby={errorId ?? (local ? `${id}-local` : undefined)}
          className={cx(INPUT.replace('w-full', ''), 'bidi', numeric ? 'w-28' : 'w-full sm:w-72')} />}
        {s.plain?.unit && <span className="text-meta text-muted">{s.plain.unit}</span>}
        {changed && <Button type="submit" tone="primary" busy={busy}>Save</Button>}
      </div>
      {local && <p id={`${id}-local`} role="alert" className="mt-1 text-meta text-bad">{local}</p>}
      {errorLine}
    </form>
  );
}
