import { ArrowDown, ArrowUp, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { roleLine, type PersonasResponse, type ProjectsResponse } from '../../../../../contracts/api.ts';
import type { TeamPattern, WorkflowResponse, WorkflowTeamsResponse, WorkflowTemplateInfo } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { Bidi, Button, INPUT, Notice, Pending } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';

const ROLES: Record<TeamPattern, (i: number) => string> = {
  pipeline: (i) => `Step ${i + 1}`,
  'review-loop': (i) => (i === 0 ? 'Doer' : 'Reviewer'),
  manager: (i) => (i === 0 ? 'Manager' : 'Works when asked'),
  escalation: (i) => (i === 0 ? 'Worker' : 'Decider'),
  dispatch: (i) => (i === 0 ? 'Lead' : 'Member'),
};

// The personas a team template asks for, then the draft it makes through the team route.
export function TeamBuilder({ template, onCancel, onCreated }: { template: WorkflowTemplateInfo & { team: NonNullable<WorkflowTemplateInfo['team']> }; onCancel: () => void; onCreated: (workflowId: string) => void }) {
  const personasRes = useResource<PersonasResponse>('/api/personas');
  const projectsRes = useResource<ProjectsResponse>('/api/projects');
  const teams = useResource<WorkflowTeamsResponse>('/api/workflow-teams');
  const { pattern, minPersonas: min, maxPersonas: max } = template.team;
  const [order, setOrder] = useState<string[]>([]);
  const [name, setName] = useState(template.title);
  const [rounds, setRounds] = useState('');
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!personasRes.data || !teams.data) return <Pending error={personasRes.error ?? teams.error} failed="Personas did not load" onRetry={() => { void personasRes.reload(); void teams.reload(); }} label="Loading personas…" shape="rows" rows={2} />;
  const personas = personasRes.data.personas;
  const projects = (projectsRes.data?.projects ?? []).filter((p) => !p.personal);
  const limits = teams.data.limits;
  const most = Math.min(max, limits.members);
  const byId = new Map(personas.map((p) => [p.id, p]));
  const toggle = (id: string) => setOrder((o) => (o.includes(id) ? o.filter((x) => x !== id) : o.length >= most ? [...o.slice(1), id] : [...o, id]));
  const move = (i: number, by: number) => setOrder((o) => { const n = [...o]; [n[i], n[i + by]] = [n[i + by], n[i]]; return n; });
  const ready = name.trim() !== '' && order.length >= min && order.length <= most;
  const picks = pattern === 'pipeline' || pattern === 'dispatch' ? null : pattern === 'review-loop' || pattern === 'escalation' ? ['Rounds at most', limits.rounds] as const : ['Turns at most', limits.turns] as const;

  const create = async () => {
    setBusy(true); setError(null);
    try {
      const made = await api<WorkflowResponse>('/api/workflows/from-team', { method: 'POST', body: { name: name.trim(), pattern, personaIds: order, ...(picks && rounds.trim() ? { rounds: Number(rounds) } : {}), ...(projectId ? { projectId } : {}) } });
      onCreated(made.workflow.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (personas.length < min) {
    return (
      <div className="space-y-3">
        <Notice tone="warn" title={`${template.title} needs ${min} personas`}>
          <p>You have {personas.length}. Make the others from a ready role, then come back to this template.</p>
          <a className="mt-2 inline-block font-medium text-live hover:underline" href="#/personas">Make a persona from a role</a>
        </Notice>
        <Button onClick={onCancel}>Back to templates</Button>
      </div>
    );
  }

  return (
    <form aria-label={`Use ${template.title}`} className="space-y-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <p className="text-body text-ink">{template.summary}</p>
      {error && <Notice tone="bad" title="Not made">{error}</Notice>}
      <fieldset className="space-y-2">
        <legend className="text-label font-medium text-faint">Personas, in order{min === most ? ` (${min})` : ` (${min} to ${most})`}</legend>
        <ul className="max-h-[35dvh] divide-y divide-rule overflow-y-auto rounded-box border border-rule">
          {order.map((id, i) => (
            <li key={id} className="flex items-center gap-2 bg-live-soft px-3 py-2">
              <input type="checkbox" checked aria-label={`${byId.get(id)?.name} is in the team`} onChange={() => toggle(id)} className="size-4 accent-live" />
              <span className="w-28 shrink-0 text-meta font-medium text-live">{ROLES[pattern](i)}</span>
              <Bidi className="min-w-0 flex-1 truncate text-body font-medium text-ink">{byId.get(id)?.name}</Bidi>
              <Button tone="quiet" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${byId.get(id)?.name} up`} className="px-2" />
              <Button tone="quiet" icon={ArrowDown} disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${byId.get(id)?.name} down`} className="px-2" />
            </li>
          ))}
          {personas.filter((p) => !order.includes(p.id)).map((p) => (
            <li key={p.id} className="flex items-center gap-2 px-3 py-2">
              <input type="checkbox" checked={false} aria-label={`Add ${p.name} to the team`} onChange={() => toggle(p.id)} className="size-4 accent-live" />
              <Bidi className="shrink-0 text-body text-ink">{p.name}</Bidi>
              <Bidi className="min-w-0 flex-1 truncate text-note text-muted">{roleLine(p.instructions)}</Bidi>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Workflow name
          <input className={`bidi ${INPUT}`} dir="auto" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        {picks && (
          <label className="flex flex-col gap-1 text-label font-medium text-faint">{picks[0]}
            <input className={INPUT} inputMode="numeric" value={rounds} onChange={(e) => setRounds(e.target.value.replace(/\D/g, ''))} placeholder={String(picks[1])} />
          </label>
        )}
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Works in project
          <select className={INPUT} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Asked when it runs</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" tone="primary" icon={UsersRound} busy={busy} disabled={!ready}>Make the workflow</Button>
        <Button tone="quiet" onClick={onCancel}>Back to templates</Button>
        <span className="text-note text-muted">It opens in the builder, where you can change any step.</span>
      </div>
    </form>
  );
}
