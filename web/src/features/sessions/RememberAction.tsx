import { Brain, Check } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { MEMORY_KINDS, type MemoryKind, type MemoryResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, TEXTAREA } from '../../shared/ui.tsx';
import { KIND_LABEL } from '../memory/index.ts';

const SELECT = 'h-9 rounded-box border border-field bg-paper px-2.5 text-body text-ink';

// everywhere: the conversation is in the personal space, so a memory starts out for every project.
// Set by the Sessions screen of the personal space, above the projects.
export const PersonalSpace = createContext(false);
export const RememberContext = createContext<{ projectId: string; onGo?: (view: string) => void; everywhere?: boolean } | null>(null);

type Phase = 'idle' | 'form' | 'saved';

export function RememberAction({ text }: { text: string }) {
  const ctx = useContext(RememberContext);
  const [phase, setPhase] = useState<Phase>('idle');
  const [max, setMax] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [cut, setCut] = useState(false);
  const [kind, setKind] = useState<MemoryKind>('fact');
  const [everywhere, setEveryWhere] = useState(ctx?.everywhere === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (phase === 'form' && max !== null) field.current?.focus();
    else if (phase === 'saved') status.current?.focus();
    else if (phase === 'idle' && moved.current) trigger.current?.querySelector('button')?.focus();
  }, [phase, max]);

  if (!ctx || !text.trim()) return null;

  const open = async () => {
    setError(null); setPhase('form'); moved.current = true;
    try {
      const limit = (await api<MemoryResponse>('/api/memory')).budget.entryChars;
      const trimmed = text.trim();
      setMax(limit); setDraft(trimmed.slice(0, limit)); setCut(trimmed.length > limit);
    } catch (e) { setError((e as Error).message); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api<MemoryResponse>('/api/memory/entries', { method: 'POST', body: { text: draft.trim(), kind, projectId: everywhere ? null : ctx.projectId } });
      setPhase('saved');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (phase === 'idle') return <span ref={trigger}><Button tone="quiet" icon={Brain} onClick={() => void open()} aria-label="Remember this" className="h-7 px-2 text-meta">Remember</Button></span>;
  if (phase === 'saved') return (
    <div ref={status} tabIndex={-1} role="status" className="flex flex-wrap items-center gap-2 text-note text-muted outline-none">
      <Check aria-hidden className="size-4 text-ok" />Remembered
      {ctx.onGo && <button type="button" className="text-live hover:underline" onClick={() => ctx.onGo?.('memory')}>Open Memory</button>}
    </div>
  );
  return (
    <form className="w-full max-w-[60ch] space-y-2 surface rounded-panel p-3 text-left" aria-label="Remember this" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void save(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') setPhase('idle'); }}>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {max !== null && (
        <>
          <label className="block text-meta font-medium text-faint" htmlFor="remember-text">What to remember</label>
          <textarea id="remember-text" ref={field} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={max} rows={4} dir="auto" className={TEXTAREA} />
          <div className="text-meta text-faint" aria-live="polite">
            {cut && <span className="text-warn">Cut to the first {max} characters; edit it to keep the part that matters. </span>}{draft.length}/{max}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="remember-kind">Kind</label>
            <select id="remember-kind" className={SELECT} value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)}>
              {MEMORY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <label className="sr-only" htmlFor="remember-scope">Scope</label>
            <select id="remember-scope" className={SELECT} value={everywhere ? 'all' : 'project'} onChange={(e) => setEveryWhere(e.target.value === 'all')}>
              <option value="project">{ctx.everywhere ? 'Only this space' : 'Only this project'}</option>
              <option value="all">Every project</option>
            </select>
          </div>
        </>
      )}
      <div className="flex gap-2">
        {max !== null && <Button type="submit" tone="primary" busy={busy} disabled={!draft.trim()}>Save</Button>}
        <Button disabled={busy} onClick={() => setPhase('idle')}>Cancel</Button>
      </div>
    </form>
  );
}
