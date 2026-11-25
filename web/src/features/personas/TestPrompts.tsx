import { FlaskConical, Plus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { PersonaTestPrompt, PersonaTestPromptFields, PersonaTestRun, PersonaTestsResponse, PersonaTestsRunResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, Notice, Panel, TEXTAREA } from '../../shared/ui.tsx';
import { blankCheck, CheckRow } from './CheckRow.tsx';
import type { Draft } from './personaDraft.ts';
import { useResource } from '../../shared/useResource.ts';

type Row = PersonaTestPromptFields & { id?: string };
const OUTCOME: Record<PersonaTestRun['outcome'], string> = { pass: 'Passed', fail: 'Failed', error: 'Error, not a pass' };
const fieldsOf = (p: PersonaTestPrompt): Row => ({ id: p.id, title: p.title, prompt: p.prompt, checks: p.checks });

export function TestPrompts({ personaId, draft, dirty }: { personaId: string; draft: Draft; dirty: boolean }) {
  const { data, error: loadError, reload } = useResource<PersonaTestsResponse>(`/api/personas/${personaId}/tests`);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [runs, setRuns] = useState<Record<string, PersonaTestRun>>({});
  const [regressions, setRegressions] = useState<string[]>([]);
  const [busy, setBusy] = useState<'save' | 'run' | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data) return <Panel label="Test prompts" title="Test prompts"><p className="p-4 text-body text-muted">{loadError ?? 'Loading test prompts…'}</p></Panel>;
  const list = rows ?? data.prompts.map(fieldsOf);
  const change = (i: number, patch: Partial<Row>) => setRows(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const shown = (r: Row) => runs[r.id ?? ''] ?? data.lastRuns.find((x) => x.promptId === r.id);
  const guard = async (kind: 'save' | 'run', work: () => Promise<void>) => { setBusy(kind); setError(null); try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); } };

  const save = () => guard('save', async () => { await api(`/api/personas/${personaId}/tests`, { method: 'PUT', body: { prompts: list } }); setRows(null); await reload(); });
  const run = () => guard('run', async () => {
    const r = await api<PersonaTestsRunResponse>('/api/personas/tests/run', { method: 'POST', body: { personaId, draft, record: !dirty } });
    setRuns(Object.fromEntries(r.runs.map((x) => [x.promptId, x]))); setRegressions(r.regressions);
    if (!dirty) await reload();
  });

  return (
    <Panel label="Test prompts" title="Test prompts">
      <div className="space-y-3 p-4">
        <p className="max-w-[72ch] text-note text-muted">Prompts with checks, run against this draft. A reply that cannot be judged counts as an error, never a pass. A drop from passing is shown, and you can still save.</p>
        {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
        {regressions.length > 0 && <Notice tone="warn" title="Something that passed before does not now">{regressions.map((id) => list.find((r) => r.id === id)?.title).filter(Boolean).join(', ')}</Notice>}
        {list.map((r, i) => {
          const last = shown(r);
          return (
            <section key={r.id ?? i} aria-label={`Test prompt ${r.title || i + 1}`} className="space-y-2 rounded-panel bg-bubble p-3">
              <div className="flex gap-2">
                <input className={`bidi ${INPUT}`} dir="auto" aria-label="Test title" value={r.title} onChange={(e) => change(i, { title: e.target.value })} placeholder="Greets politely" />
                <button type="button" aria-label="Remove test prompt" onClick={() => setRows(list.filter((_, j) => j !== i))} className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:text-ink"><Trash2 aria-hidden className="size-4" /></button>
              </div>
              <textarea className={`${TEXTAREA} min-h-16`} dir="auto" aria-label="Prompt to send" value={r.prompt} onChange={(e) => change(i, { prompt: e.target.value })} placeholder="What the person says" />
              {r.checks.map((c, j) => <CheckRow key={j} check={c} onChange={(n) => change(i, { checks: r.checks.map((x, k) => (k === j ? n : x)) })} onRemove={() => change(i, { checks: r.checks.filter((_, k) => k !== j) })} />)}
              {r.checks.length < settings.personaTestChecks && <Button tone="quiet" icon={Plus} onClick={() => change(i, { checks: [...r.checks, blankCheck('contains')] })}>Add a check</Button>}
              {last && (
                <p role="status" className="text-note text-muted">
                  <span className={last.outcome === 'pass' ? 'text-ink' : 'text-bad'}>{OUTCOME[last.outcome]}</span>
                  {last.checks.filter((c) => !c.ok).map((c) => <Bidi key={c.index} className="ms-2">{c.detail}</Bidi>)}
                </p>
              )}
            </section>
          );
        })}
        <div className="flex flex-wrap gap-2">
          {list.length < settings.personaTests && <Button icon={Plus} onClick={() => setRows([...list, { title: '', prompt: '', checks: [blankCheck('contains')] }])}>Add a test prompt</Button>}
          <Button icon={Save} busy={busy === 'save'} onClick={() => void save()}>Save test prompts</Button>
          <Button tone="primary" icon={FlaskConical} busy={busy === 'run'} disabled={list.length === 0 || rows !== null} onClick={() => void run()}>Run tests on this draft</Button>
        </div>
      </div>
    </Panel>
  );
}
