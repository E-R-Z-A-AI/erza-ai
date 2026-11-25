import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TaskRow, TasksResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { READING } from '../../shared/status.ts';
import { Bay, Bidi, Button, Details, Field, Filter, Notice, PageHeader, StateCell, StateText, Strip, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { claimHint, EVIDENCE_FILTERS, evidenceLook, staleClaimLook, taskLook } from './looks.ts';
import { TaskDetailPanel } from './TaskDetailPanel.tsx';

const BAYS: { title: string; states: string[] }[] = [
  { title: 'Blocked', states: ['blocked'] },
  { title: 'In progress', states: ['claimed', 'active'] },
  { title: 'In review', states: ['review'] },
  { title: 'Not started', states: ['draft', 'ready'] },
  { title: 'Done', states: ['done'] },
  { title: 'Cancelled', states: ['cancelled'] },
];
const KNOWN_STATES = new Set(BAYS.flatMap((b) => b.states));

const scopeOf = (t: TaskRow) => t.id.split('/')[0] ?? '';

// embedded: a tab inside another screen, whose tab already names it, so only the intro stays.
export function TasksView({ projectId, embedded = false, selected: initial = null, onSelected, onSession }: { projectId: string; embedded?: boolean; selected?: string | null; onSelected?: (id: string | null) => void; onSession?: (draft: string) => void }) {
  const { data, error, reload } = useResource<TasksResponse>(`/api/projects/${projectId}/tasks`);
  const tasks = data?.tasks ?? null;
  const reportAt = data?.reportAt ?? null;
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const tried = useRef(false);
  // Evidence comes from the harness report; it is read once on opening, as the Overview and Kit screens do.
  const readReport = async () => {
    setReading(true); setReadError(null);
    try { await api(`/api/projects/${projectId}/report`, { method: 'POST' }); await reload(); }
    catch (e) { setReadError((e as Error).message); }
    finally { setReading(false); }
  };
  useEffect(() => {
    if (!data || data.reportAt || data.tasks.length === 0 || tried.current) return;
    tried.current = true;
    void readReport();
  });
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [owner, setOwner] = useState('');
  const [scope, setScope] = useState('');
  const [evidence, setEvidence] = useState('');
  const [selected, setSelectedState] = useState<string | null>(initial);
  const setSelected = (id: string | null) => { setSelectedState(id); onSelected?.(id); };

  const options = useMemo(() => {
    const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort();
    return { states: uniq((tasks ?? []).map((t) => t.state)), owners: uniq((tasks ?? []).map((t) => t.owner)), scopes: uniq((tasks ?? []).map(scopeOf)) };
  }, [tasks]);

  const visible = useMemo(() => (tasks ?? []).filter((t) => {
    const q = query.trim().toLowerCase();
    if (q && !`${t.id} ${t.title} ${t.owner} ${t.detail?.writes.join(' ') ?? ''}`.toLowerCase().includes(q)) return false;
    return (!state || t.state === state) && (!owner || t.owner === owner) && (!scope || scopeOf(t) === scope) && (!evidence || evidenceLook(t.state, t.evidence.status).label === evidence);
  }), [tasks, query, state, owner, scope, evidence]);

  const filtered = !!(query || state || owner || scope || evidence);
  const current = tasks?.find((t) => t.id === selected) ?? null;
  const intro = <>Task contracts for this project. State, evidence and which agent holds each task come from the Agent Harness Kit; acceptance happens only through the kit, never here.{reportAt && <> Evidence as of <When at={reportAt} />.</>}</>;
  const introDetails = (
    <Details className="border-0 pt-0">
      <p className="text-meta text-muted">Stored under <code>.agents/tasks/</code>. Read via <code>workflow.ps1</code>; accepted via <code>workflow.ps1 tasks accept</code>.</p>
    </Details>
  );
  const columns = [
    { label: 'Task', className: 'flex-1' },
    { label: 'Owner', className: cx('sm:w-32 sm:shrink-0', current && 'xl:hidden 2xl:block') },
    { label: 'Claimed by', className: cx('sm:w-36 sm:shrink-0', current && 'xl:hidden 2xl:block') },
    { label: 'Evidence', className: 'sm:w-44 sm:shrink-0' },
    { label: 'Context', className: 'hidden sm:w-32 sm:shrink-0 2xl:block' },
  ];
  const bays = [...BAYS, { title: 'Other states', states: [...new Set(visible.map((t) => t.state).filter((s) => !KNOWN_STATES.has(s)))] }];

  return (
    <div className="space-y-5">
      {embedded
        ? <div className="space-y-1.5"><p className="max-w-[80ch] text-body text-muted">{intro}</p>{introDetails}</div>
        : <div className="space-y-1.5"><PageHeader title="Tasks" sub={intro} />{introDetails}</div>}
      {error && <Notice tone="bad" title="Could not load tasks" onRetry={() => void reload()}>{error}</Notice>}
      {!reportAt && !reading && tried.current && tasks && tasks.length > 0 && <Notice tone="warn" title="The harness report could not be read, so evidence is unknown" onRetry={() => void readReport()}>{readError}</Notice>}

      {tasks && tasks.length > 0 && (
        <div className="flex flex-wrap items-end gap-2" role="search">
          <label className="relative min-w-[220px] flex-1">
            <span className="sr-only">Search tasks</span>
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search id, title, owner, paths" dir="auto"
              className="bidi h-9 w-full rounded-full border border-field bg-bubble ps-9 pe-2 text-body text-ink placeholder:text-faint" />
          </label>
          <Filter label="State" value={state} onChange={setState} options={options.states} />
          <Filter label="Owner" value={owner} onChange={setOwner} options={options.owners} />
          <Filter label="Scope" value={scope} onChange={setScope} options={options.scopes} />
          <Filter label="Evidence" value={evidence} onChange={setEvidence} options={EVIDENCE_FILTERS} />
          {filtered && <Button tone="quiet" icon={X} onClick={() => { setQuery(''); setState(''); setOwner(''); setScope(''); setEvidence(''); }}>Clear</Button>}
        </div>
      )}

      {tasks === null && !error && <div className="text-body text-muted" role="status">Loading tasks…</div>}
      {tasks?.length === 0 && <Notice tone="neutral" title="No task contracts">There are no task contracts in this project yet. Parallel work gets one folder per task; inline work needs none.</Notice>}
      {tasks && tasks.length > 0 && visible.length === 0 && <Notice tone="neutral" title="No task matches these filters" />}

      <div className={cx('grid gap-5', current && 'xl:grid-cols-[minmax(0,1fr)_var(--panel-w)]')}>
        <div className="min-w-0 space-y-5">
          {bays.map((bay) => {
            const rows = visible.filter((t) => bay.states.includes(t.state));
            if (rows.length === 0) return null;
            return (
              <Bay key={bay.title} title={bay.title} count={rows.length} columns={columns}>
                {rows.map((t) => {
                  const ev = reading && !reportAt ? READING : evidenceLook(t.state, t.evidence.status);
                  return (
                    <Strip key={t.id} selected={t.id === selected} onSelect={() => setSelected(t.id === selected ? null : t.id)} label={`${t.id} ${t.title}`}
                      state={<StateCell look={taskLook(t.state)} size="sm" />}>
                      <div className="flex min-w-0 flex-1 items-baseline gap-3 px-3 py-1.5">
                        <span className="shrink-0 font-mono text-note font-semibold">{t.id}</span>
                        <Bidi className="line-clamp-2 min-w-0 text-item break-words">{t.title}</Bidi>
                      </div>
                      <Field label="Owner" className={columns[1].className}><Bidi>{t.owner || '—'}</Bidi></Field>
                      <Field label="Claimed by" className={columns[2].className} title={t.claim ? claimHint(t.claim) : undefined}>
                        {t.claim ? (t.claim.stale ? <StateText look={staleClaimLook(t.claim)} /> : <Bidi>{t.claim.agent}</Bidi>) : '—'}
                      </Field>
                      <Field label="Evidence" className={columns[3].className}><StateText look={ev} /></Field>
                      <Field label="Context" className={columns[4].className}>{t.tokens != null ? `${t.tokens} / ${t.budget ?? '—'}` : '—'}</Field>
                    </Strip>
                  );
                })}
              </Bay>
            );
          })}
        </div>
        {current && <TaskDetailPanel projectId={projectId} task={current} all={tasks ?? []} onSelect={setSelected} onClose={() => setSelected(null)} onSession={onSession} onChanged={() => void reload()} />}
      </div>
    </div>
  );
}
