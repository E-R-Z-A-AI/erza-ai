import { useState } from 'react';
import { TASK_KINDS, type AgentChoicesResponse, type PolicyPatch, type RoutingPolicyResponse, type TaskKind } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { MyRules } from './MyRules.tsx';
import { POLICY_PATH } from './routingApi.ts';
import { TestRequest } from './TestRequest.tsx';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';

// The routing rows of a project: only what differs from Settings, each marked, with Reset. Self-contained so a project settings page can mount it.
export function ProjectRouting({ projectId }: { projectId: string }) {
  const own = `${POLICY_PATH}?projectId=${encodeURIComponent(projectId)}`;
  const project = useResource<RoutingPolicyResponse>(own);
  const settings = useResource<RoutingPolicyResponse>(POLICY_PATH);
  const choices = useResource<AgentChoicesResponse>('/api/agents/choices');
  const [error, setError] = useState<string | null>(null);
  if (!project.data || !settings.data) return null;
  const patch: PolicyPatch = project.data.file.projects[projectId] ?? {};
  const tiers = settings.data.policy.tiers;
  const put = async (next: PolicyPatch) => {
    setError(null);
    try { await api(`${POLICY_PATH}/projects/${encodeURIComponent(projectId)}`, { method: 'PUT', body: { patch: next } }); await project.reload(); }
    catch (e) { setError((e as Error).message); }
  };
  const reset = async () => { setError(null); try { await api(`${POLICY_PATH}/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' }); await project.reload(); } catch (e) { setError((e as Error).message); } };
  const changed = (kind: TaskKind) => Boolean(patch.kinds?.[kind] || patch.prefer?.[kind] || patch.table?.[kind]);
  const agents = (choices.data?.choices ?? []).filter((c) => c.profile.available && c.profile.model);
  const off = patch.mode === 'off';
  return (
    <div className="space-y-4">
      <Panel label="Project routing" title="Routing in this project" action={Object.keys(patch).length ? <Button tone="quiet" onClick={() => void reset()}>Reset all</Button> : undefined}>
        <p className="border-b border-rule px-4 py-2.5 text-body text-muted">Only what differs from Settings is kept here. A project can make a floor stricter or prefer an agent, never loosen a rule.</p>
        {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
        <label className="flex items-center gap-2 px-4 py-2.5 text-body">
          <input type="checkbox" checked={!off} onChange={(e) => void put({ ...patch, mode: e.target.checked ? 'on' : 'off' })} />
          Route work in this project <span className="text-meta text-muted">{off ? 'changed here' : 'from Settings'}</span>
        </label>
        <ul className="divide-y divide-rule border-t border-rule">
          {TASK_KINDS.map((kind) => (
            <li key={kind} className="grid grid-cols-2 items-center gap-2 px-4 py-2.5 sm:grid-cols-4">
              <p className="font-medium text-ink">{kind}</p>
              <label className="flex flex-col gap-0.5 text-meta text-muted">Floor
                <select aria-label={`${kind} floor`} value={project.data!.policy.kinds[kind].floor} className={SELECT}
                  onChange={(e) => void put({ ...patch, kinds: { ...patch.kinds, [kind]: { ...patch.kinds?.[kind], floor: e.target.value } }, table: { ...patch.table, [kind]: Object.fromEntries((['S', 'M', 'L', 'XL'] as const).map((s) => [s, tiers[Math.max(tiers.indexOf(project.data!.policy.table[kind][s]), tiers.indexOf(e.target.value))]!])) } })}>
                  {tiers.slice(tiers.indexOf(settings.data!.policy.kinds[kind].floor)).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-meta text-muted">Preferred agent
                <select aria-label={`${kind} preferred agent`} value={patch.prefer?.[kind]?.[0] ?? ''} className={SELECT}
                  onChange={(e) => void put({ ...patch, prefer: { ...patch.prefer, [kind]: e.target.value ? [e.target.value] : [] } })}>
                  <option value="">none</option>
                  {agents.map((c) => <option key={c.profile.id} value={c.profile.id}>{c.profile.label}</option>)}
                </select>
              </label>
              <p className="text-meta text-muted">{changed(kind) ? 'changed here' : 'from Settings'}</p>
            </li>
          ))}
        </ul>
      </Panel>
      <MyRules rules={patch.myRules ?? []} instructions={patch.instructions ?? ''} tiers={tiers} projectId={projectId}
        onSave={async (change) => { await api(`${POLICY_PATH}/projects/${encodeURIComponent(projectId)}`, { method: 'PUT', body: { patch: { ...patch, ...change } } }); await project.reload(); }} />
      <TestRequest projectId={projectId} />
    </div>
  );
}
