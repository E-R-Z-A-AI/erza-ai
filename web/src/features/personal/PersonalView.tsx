import { useEffect, useState } from 'react';
import type { HealthResponse, MemoryResponse, PersonalHandoffsResponse, PersonalResponse, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { PERSONAL_NAME as TITLE } from '../../shared/personalSpace.ts';
import { settings } from '../../shared/settings.ts';
import { PageHeader, Pending } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { SessionsView } from '../sessions/index.ts';
import { MapSummary } from '../project-map/index.ts';
import { HandoffList } from './HandoffList.tsx';
import { StatusPanel } from './StatusPanel.tsx';
import { personalStarters } from './starters.ts';
import { whileVisible } from '../../shared/visible.ts';

// The space above the projects: the Sessions screen over a folder ERZA owns, made the first time it is opened.
// onOpened: the space may have just been made, so the app learns its id and links to its conversations land here.
export function PersonalView({ health, healthError, onGo, onOpened }: { health: HealthResponse | null; healthError: string | null; onGo: (view: string, projectId?: string | null) => void; onOpened: () => void }) {
  const [space, setSpace] = useState<ProjectListItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const handoffs = useResource<PersonalHandoffsResponse>('/api/personal/handoffs');
  const memory = useResource<MemoryResponse>('/api/memory').data;

  useEffect(() => {
    let live = true;
    api<PersonalResponse>('/api/personal', { method: 'POST' }).then((r) => { if (live) { setSpace(r.project); onOpened(); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // A personal conversation may propose a hand-off at any moment while it runs.
  const { reload } = handoffs;
  useEffect(() => {
    return whileVisible(() => { void reload(); }, settings.sessionPollMs);
  }, [reload]);

  if (!space) return <div className="space-y-6"><PageHeader title={TITLE} /><Pending error={error} failed="The personal space did not open" onRetry={() => { setError(null); setAttempt((n) => n + 1); }} label="Opening your personal space…" shape="rows" rows={3} /></div>;
  return (
    <SessionsView project={space} projects={[]} health={health} healthError={healthError} title={TITLE} onChanged={() => void reload()} onGo={(v) => onGo(v)}
      ideas={personalStarters(memory?.identityPath ?? null, Boolean(memory?.identity.trim()))}
      above={(
        <div className="space-y-5">
          <StatusPanel onGo={onGo} />
          <MapSummary onGo={onGo} top={settings.mapSummaryShared} />
          <HandoffList handoffs={handoffs.data?.handoffs ?? []} onChanged={() => void reload()} onGo={onGo} />
        </div>
      )} />
  );
}
