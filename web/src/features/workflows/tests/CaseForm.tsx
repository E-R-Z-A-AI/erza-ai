import { useState } from 'react';
import type { TestCase, TestCheck } from '../../../../../contracts/workflow-tests.ts';
import { Button, Field, INPUT, TEXTAREA } from '../../../shared/ui.tsx';

const show = (v: unknown) => (v === undefined ? '' : JSON.stringify(v, null, 1));
const parse = (text: string, what: string): unknown => {
  try { return JSON.parse(text); } catch { throw new Error(`${what} is not valid JSON.`); }
};

type Row = { kind: TestCheck['kind']; key: string; value: string };
const rowOf = (c: TestCheck): Row => (c.kind === 'cel' ? { kind: 'cel', key: '', value: c.src } : { kind: c.kind, key: c.key, value: JSON.stringify(c.value) ?? '' });
const checkOf = (r: Row): TestCheck => (r.kind === 'cel' ? { kind: 'cel', src: r.value } : { kind: r.kind, key: r.key, value: parse(r.value, `The value for "${r.key}"`) });

export function CaseForm({ initial, onSave, onCancel }: { initial: TestCase; onSave: (c: TestCase) => Promise<boolean>; onCancel: () => void }) {
  const [name, setName] = useState(initial.name);
  const [input, setInput] = useState(show(initial.input));
  const [decisions, setDecisions] = useState((initial.decisions ?? []).join(', '));
  const [stubs, setStubs] = useState(initial.stubs ? show(initial.stubs) : '');
  const [status, setStatus] = useState(initial.expect.status ?? 'finished');
  const [live, setLive] = useState(initial.live === true);
  const [rows, setRows] = useState<Row[]>(initial.expect.checks.map(rowOf));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = (i: number, patch: Partial<Row>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setError(null);
    let built: TestCase;
    try {
      const parsedInput = parse(input || '{}', 'The input');
      if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) throw new Error('The input must be a JSON object.');
      const list = decisions.split(',').map((d) => d.trim()).filter(Boolean);
      built = {
        id: initial.id, name: name.trim(), input: parsedInput as Record<string, unknown>,
        ...(list.length ? { decisions: list } : {}), ...(stubs.trim() ? { stubs: parse(stubs, 'The recorded answers') as TestCase['stubs'] } : {}),
        ...(live ? { live } : {}), expect: { ...(status === 'finished' ? {} : { status }), checks: rows.map(checkOf) },
      };
    } catch (e) { setError((e as Error).message); return; }
    setBusy(true);
    if (!(await onSave(built))) setBusy(false);
  };

  return (
    <form className="space-y-3 rounded-box border border-rule p-3" aria-label="Test case" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="Name"><input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Input (JSON)"><textarea className={TEXTAREA} rows={3} value={input} onChange={(e) => setInput(e.target.value)} /></Field>
      <Field label="Approval decisions, in order (approve, reject or text)"><input className={INPUT} value={decisions} onChange={(e) => setDecisions(e.target.value)} /></Field>
      <Field label="Recorded answers for web calls and models (JSON)"><textarea className={TEXTAREA} rows={3} value={stubs} placeholder='{"model":{"*":"text"},"http":[{"match":"/api/x","body":{}}]}' onChange={(e) => setStubs(e.target.value)} /></Field>
      <Field label="The run must end"><select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="finished">Finished</option><option value="waiting">Waiting for an approval</option><option value="failed">Failed</option></select></Field>
      <fieldset className="space-y-2">
        <legend className="text-label font-medium text-faint">Then the final state must satisfy</legend>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2" data-check>
            <select className={INPUT} aria-label="Kind of check" value={r.kind} onChange={(e) => edit(i, { kind: e.target.value as Row['kind'] })}><option value="equals">equals</option><option value="contains">contains</option><option value="cel">expression</option></select>
            {r.kind === 'cel'
              ? <input className={`${INPUT} col-span-2`} aria-label="Expression that must be true" placeholder="state.total > 0" value={r.value} onChange={(e) => edit(i, { value: e.target.value })} />
              : <><input className={INPUT} aria-label="State key" placeholder="state key" value={r.key} onChange={(e) => edit(i, { key: e.target.value })} /><input className={INPUT} aria-label="Expected value (JSON)" placeholder='"expected"' value={r.value} onChange={(e) => edit(i, { value: e.target.value })} /></>}
            <Button tone="quiet" aria-label="Remove check" onClick={() => setRows(rows.filter((_, n) => n !== i))}>Remove</Button>
          </div>
        ))}
        <Button type="button" onClick={() => setRows([...rows, { kind: 'equals', key: '', value: '' }])}>Add a check</Button>
      </fieldset>
      <label className="flex items-center gap-2 text-body"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />Needs a real model or service: the publish gate skips it</label>
      {error && <p role="alert" className="text-body text-bad">{error}</p>}
      <div className="flex gap-2"><Button type="submit" tone="primary" busy={busy}>Save case</Button><Button type="button" tone="quiet" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
