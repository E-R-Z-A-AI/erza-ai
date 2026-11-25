import { Play, Plus } from 'lucide-react';
import { useState } from 'react';
import type { TestCase } from '../../../../../contracts/workflow-tests.ts';
import { TONE_TEXT } from '../../../shared/status.ts';
import { Button, Notice } from '../../../shared/ui.tsx';
import { CaseForm } from './CaseForm.tsx';
import type { Tests } from './useTests.ts';

export interface LastRun { input: unknown; values: Record<string, unknown> }

const OUTCOME = { passed: { label: 'Passed', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' }, skipped: { label: 'Skipped', tone: 'neutral' } } as const;
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function TestsTab({ tests, canChange, canRun, last }: { tests: Tests; canChange: boolean; canRun: boolean; last: LastRun | null }) {
  const [editing, setEditing] = useState<TestCase | null>(null);
  const cases = tests.cases;
  if (!cases) return tests.error ? <Notice tone="bad" title="Tests did not load">{tests.error}</Notice> : <p role="status" className="text-note text-muted">Loading tests…</p>;

  const fromLast = (): TestCase => ({
    id: newId(), name: 'From the last run',
    input: last && typeof last.input === 'object' && last.input && !Array.isArray(last.input) ? (last.input as Record<string, unknown>) : {},
    expect: { checks: Object.entries(last?.values ?? {}).filter(([, v]) => v !== null && v !== undefined).slice(0, 20).map(([key, value]) => ({ kind: 'equals' as const, key, value })) },
  });
  const blank = (): TestCase => ({ id: newId(), name: 'New test', input: {}, expect: { checks: [] } });
  const store = async (next: TestCase) => {
    const ok = await tests.save(cases.some((c) => c.id === next.id) ? cases.map((c) => (c.id === next.id ? next : c)) : [...cases, next]);
    if (ok) setEditing(null);
    return ok;
  };
  const atMax = cases.length >= tests.max;

  return (
    <div className="space-y-3" data-tests>
      <p className="text-body text-muted" data-gate-note>
        {cases.length ? `Publishing runs these ${cases.length} test${cases.length === 1 ? '' : 's'} first and is refused if one fails.` : 'A workflow with no tests publishes straight away. Add one and publishing waits for it to pass.'} Tests use recorded answers, never real services.
      </p>
      {tests.error && <Notice tone="bad" title="Tests">{tests.error}</Notice>}
      <div className="flex flex-wrap gap-2">
        {canRun && <Button icon={Play} tone="primary" busy={tests.running} disabled={!cases.length} onClick={() => void tests.run()}>Run the tests</Button>}
        {canChange && <Button icon={Plus} disabled={atMax || !last} title={last ? undefined : 'Run the workflow once first'} onClick={() => setEditing(fromLast())}>Add from the last run</Button>}
        {canChange && <Button disabled={atMax} onClick={() => setEditing(blank())}>Add a blank test</Button>}
      </div>
      {atMax && <p className="text-note text-muted">At most {tests.max} tests per workflow.</p>}
      {editing && <CaseForm key={editing.id} initial={editing} onSave={store} onCancel={() => setEditing(null)} />}
      <ul aria-label="Tests of this workflow" className="space-y-1">
        {cases.map((c) => {
          const r = tests.results?.[c.id];
          const look = r ? OUTCOME[r.outcome] : null;
          return (
            <li key={c.id} data-test-case={c.id} className="space-y-1 rounded-box border border-rule px-2.5 py-1.5">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}{c.live ? ' (live)' : ''}</span>
                {look && <span data-outcome={r!.outcome} className={`text-note font-medium ${TONE_TEXT[look.tone]}`}>{look.label}</span>}
                {canChange && <><Button tone="quiet" onClick={() => setEditing(c)}>Edit</Button><Button tone="quiet" onClick={() => void tests.save(cases.filter((x) => x.id !== c.id))}>Delete</Button></>}
              </div>
              {r?.reason && <p className="text-note text-muted">{r.reason}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
