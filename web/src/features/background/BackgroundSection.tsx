import { useState } from 'react';
import type { AgentProfilesResponse } from '../../../../contracts/agents.ts';
import type { BackgroundModelChoice, BackgroundProjectSpend, BackgroundResponse, BackgroundSetting, ConsentDecision } from '../../../../contracts/background.ts';
import type { ProjectsResponse } from '../../../../contracts/projects.ts';
import { api } from '../../shared/api.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bay, Notice, Pending } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { BackgroundChoice } from './BackgroundChoice.tsx';
import { BackgroundProjects } from './BackgroundProjects.tsx';
import { BackgroundRuns } from './BackgroundRuns.tsx';
import { BackgroundSpend } from './BackgroundSpend.tsx';

const EVENTS = ['background-spend-changed', 'workflow-run-finished', 'inbox-changed'] as const;

export function BackgroundSection() {
  const overview = useResource<BackgroundResponse>('/api/background');
  const spend = useResource<BackgroundProjectSpend>('/api/background/spend');
  const profiles = useResource<AgentProfilesResponse>('/api/agents/profiles');
  const projects = useResource<ProjectsResponse>('/api/projects');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { reload } = overview;
  useLiveRefresh(EVENTS, () => { void reload(); void spend.reload(); });

  const change = async (key: string, call: () => Promise<unknown>, done: string) => {
    setBusy(key); setError(null);
    try { await call(); toast({ title: done }); } catch (e) { setError((e as Error).message); toastError('Could not change it', e); } finally { setBusy(null); await reload(); }
  };
  const save = (s: BackgroundSetting) => change('setting', () => api('/api/background/setting', { method: 'PUT', body: s }), 'Background settings saved');
  const answer = (id: string, decision: ConsentDecision, model: BackgroundModelChoice) =>
    change(id, () => api(`/api/background/consent/${encodeURIComponent(id)}`, { method: 'POST', body: { decision, model } }), 'Saved for this project');

  const d = overview.data;
  const all = profiles.data?.profiles ?? [];
  const list = (projects.data?.projects ?? []).filter((p) => p.id !== projects.data?.personalId);
  const nameOf = (id: string | null) => list.find((p) => p.id === id)?.name ?? (id ? 'A removed project' : 'No project');
  return (
    <>
      <Bay title="Background work" sub="ERZA can keep a short summary of each project up to date when it changes. It runs only on changes, never on a timer.">
        {!d && <Pending error={overview.error} failed="Background work could not be read" onRetry={() => void reload()} label="Reading…" shape="rows" rows={2} />}
        {d && (
          <>
            <BackgroundChoice key={JSON.stringify(d.setting)} setting={d.setting} profiles={all} save={save} busy={busy === 'setting'} />
            <BackgroundSpend data={d} busy={busy === 'setting'} onPause={(paused) => void save({ ...d.setting, paused })} />
            {error && <p role="alert" className="bidi px-4 pb-3 text-meta text-bad" dir="auto">{error}</p>}
          </>
        )}
      </Bay>
      {d && <BackgroundProjects data={d} projects={list} profiles={all} spend={spend.data ?? undefined} answer={(id, dec, m) => void answer(id, dec, m)} busy={busy} />}
      {d && <BackgroundRuns runs={d.runs} name={nameOf} />}
      {projects.error && !projects.data && <Notice tone="warn" title="Projects could not be read" onRetry={() => void projects.reload()} />}
    </>
  );
}
