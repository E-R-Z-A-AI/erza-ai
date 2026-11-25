import { useState } from 'react';
import type { RoutingDecision, RoutingPolicyResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button } from '../../shared/ui.tsx';
import { POLICY_PATH } from './routingApi.ts';

// "Always use this for <kind> here": a project preference, after a confirm that names the project and the kind.
export function AlwaysUse({ decision, project }: { decision: RoutingDecision; project: { id: string; name: string } }) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pinning a pick for work Auto could not read would send every unclear request to it.
  if (!decision.chosen || decision.pinned || decision.read.kind === 'unknown') return null;
  const { kind } = decision.read;
  const save = async () => {
    setError(null);
    try {
      const policy = await api<RoutingPolicyResponse>(`${POLICY_PATH}?projectId=${encodeURIComponent(project.id)}`);
      const patch = policy.file.projects[project.id] ?? {};
      await api(`${POLICY_PATH}/projects/${encodeURIComponent(project.id)}`, { method: 'PUT', body: { patch: { ...patch, prefer: { ...patch.prefer, [kind]: [decision.chosen!.profileId] } } } });
      setDone(true); setAsking(false);
    } catch (e) { setError((e as Error).message); }
  };
  if (done) return <span className="block">Saved: {decision.label} is preferred for {kind} work in {project.name}.</span>;
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className="block text-muted underline hover:text-ink">Always use this for {kind} work here</button>;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <span>Prefer {decision.label} for {kind} work in {project.name}?</span>
      <Button onClick={() => void save()}>Yes, always</Button>
      <Button tone="quiet" onClick={() => setAsking(false)}>Cancel</Button>
      {error && <span className="text-bad">{error}</span>}
    </span>
  );
}
