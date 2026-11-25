import { Search } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import type { PersonasResponse, TestResult } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { STATUS } from '../../shared/status.ts';
import { Button, INPUT, Notice, StateText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { Change } from './Change.tsx';
import { CARD_OF, DECIDER_TITLE, FLOOR_FIX, LAYER_ORDER, TOOLS } from './copy.ts';

const SELECT = 'h-11 w-full rounded-[14px] border border-field bg-paper px-2.5 text-body text-ink';
const VERDICT = { allow: { ...STATUS.verified, label: 'Allowed' }, refuse: { ...STATUS.failed, label: 'Refused' }, ask: { ...STATUS.warning, label: 'Would ask you' } } as const;
const SAID = { pass: 'passed', refuse: 'refused', allow: 'allowed', 'n/a': 'not checked here' } as const;

function Trail({ result }: { result: TestResult }) {
  const decider = result.trail.at(-1);
  const at = decider ? LAYER_ORDER.indexOf(CARD_OF[decider.layer] ?? 'rule') : -1;
  const rest = decider && result.decision !== 'ask' && CARD_OF[decider.layer] ? LAYER_ORDER.slice(at + 1) : [];
  return (
    <ol aria-label="What each layer said" className="space-y-1 text-note">
      {result.trail.map((t, i) => <li key={`${t.layer}${i}`}><span className="font-medium">{DECIDER_TITLE[t.layer]}</span>: {SAID[t.said]}{t.fact ? <span className="text-muted"> · {t.fact}</span> : null}</li>)}
      {rest.map((l) => <li key={l} className="text-faint"><span className="font-medium">{DECIDER_TITLE[l]}</span>: not reached</li>)}
    </ol>
  );
}

export function TestBox({ projectId }: { projectId: string }) {
  const [tool, setTool] = useState(TOOLS[0].value);
  const [text, setText] = useState('');
  const [persona, setPersona] = useState('');
  const [unattended, setUnattended] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [asked, setAsked] = useState('');
  const turn = useRef(0);
  const personas = useResource<PersonasResponse>('/api/personas');
  const field = TOOLS.find((t) => t.value === tool)!.field;

  const edit = <T,>(set: (v: T) => void) => (v: T) => { turn.current++; set(v); setResult(null); setError(null); setBusy(false); };

  const check = async (e: FormEvent) => {
    e.preventDefault();
    const mine = ++turn.current;
    setBusy(true); setError(null); setResult(null);
    const value = text.trim();
    try {
      const got = await api<TestResult>(`/api/projects/${projectId}/permissions/test`, { method: 'POST', body: { tool, ...(field === 'command' && value ? { command: value } : {}), ...(field === 'path' && value ? { paths: [value] } : {}), ...(persona ? { persona } : {}), unattended } });
      if (mine !== turn.current) return;
      setAsked(`${tool}${field !== 'none' && value ? ` · ${value}` : ''}`); setResult(got);
    } catch (err) { if (mine === turn.current) setError((err as Error).message); } finally { if (mine === turn.current) setBusy(false); }
  };

  return (
    <details open={typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches} className="rounded-panel border border-rule bg-paper px-4 py-3">
      <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 text-body font-medium select-none"><Search aria-hidden className="size-4 text-faint" />Test a request</summary>
      <form onSubmit={(e) => void check(e)} className="space-y-3 pt-2">
        <p className="text-note text-muted">See what a request would meet. Nothing runs and nothing is changed.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-label font-medium text-faint">Tool
            <select className={SELECT} value={tool} onChange={(e) => edit(setTool)(e.target.value)}>{TOOLS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-label font-medium text-faint">{field === 'path' ? 'Path' : 'Command'}
            <input className={`${INPUT} h-11 font-mono`} value={text} disabled={field === 'none'} placeholder={field === 'none' ? 'Not needed for this tool' : field === 'path' ? 'src/app.ts' : 'npm test'} onChange={(e) => edit(setText)(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-label font-medium text-faint">Persona (optional)
            <select className={SELECT} value={persona} onChange={(e) => edit(setPersona)(e.target.value)}>
              <option value="">None</option>
              {personas.data?.personas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex min-h-[44px] items-center gap-2.5 self-end text-body text-ink">
            <input type="checkbox" role="switch" className="size-5 accent-live" checked={unattended} onChange={(e) => edit(setUnattended)(e.target.checked)} />Nobody is watching (unattended)
          </label>
        </div>
        <Button type="submit" icon={Search} busy={busy} className="min-h-[44px]">Check</Button>
        {error && <Notice tone="bad" title="Could not check">{error}</Notice>}
      </form>
      <div role="status" aria-live="polite" aria-label="Result of the check" className="pt-3">
        {result && (
          <div className="space-y-2">
            <p className="font-mono text-note text-muted break-all">{asked}</p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body"><StateText look={VERDICT[result.decision]} />{result.ref ? <span>by <span className="font-medium">{DECIDER_TITLE[result.ref.layer]}</span>: {result.ref.fact}</span> : <span>No layer decided in advance.</span>}</div>
            <Trail result={result} />
            {result.ref?.layer === 'floor' && <p className="text-note">{FLOOR_FIX}</p>}
            {result.smallestChange && <Change change={result.smallestChange} />}
          </div>
        )}
      </div>
    </details>
  );
}
