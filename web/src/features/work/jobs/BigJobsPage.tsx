import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { Button, INPUT, Notice, Skeleton, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { epicsPath, type EpicsResponse } from '../agileApi.ts';
import { boardApi } from '../boardApi.ts';
import { WorkPage } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { BigJobRow } from './BigJobRow.tsx';
import { FromSpec } from './FromSpec.tsx';

export function BigJobsPage({ project }: { project: ProjectListItem }) {
  const epics = useResource<EpicsResponse>(epicsPath(project.id));
  useLiveRefresh(['board-changed'], () => { void epics.reload(); });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = epics.data?.epics ?? [];
  const add = async () => {
    setBusy(true); setError(null);
    try { await boardApi.create(project.id, { title: name.trim(), kind: 'epic' }); setName(''); await epics.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <WorkPage projectId={project.id} page="jobs" title="Big jobs" sub="Groups of cards that belong together, and how far each one is.">
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      <form className="flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void add(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">Name of the new big job</span>
          <input value={name} dir="auto" onChange={(e) => setName(e.target.value)} placeholder="Name of a new big job" className={cx(INPUT, 'bidi')} />
        </label>
        <Button type="submit" tone="primary" icon={Plus} busy={busy} disabled={!name.trim()}>New big job</Button>
      </form>
      {!epics.data && !epics.error && <Skeleton rows={3} shape="rows" />}
      {epics.error && !epics.data && <Notice tone="bad" title="Big jobs could not be read" onRetry={() => void epics.reload()}>{epics.error}</Notice>}
      {epics.data && list.length === 0 && <p className="text-body text-muted">A big job is a group of cards that belong together.</p>}
      {list.length > 0 && <ul aria-label="Big jobs" className="divide-y divide-rule surface rounded-panel">{list.map((r) => <BigJobRow key={r.epicId} r={r} projectId={project.id} prefix={prefixOf(project.name)} />)}</ul>}
      <details className="max-w-xl space-y-2">
        <summary className="cursor-pointer text-note text-muted">More ways to add: from a spec file</summary>
        <FromSpec projectId={project.id} onMade={epics.reload} onError={setError} />
      </details>
    </WorkPage>
  );
}
