import { Pencil, Play, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CapabilitiesResponse } from '../../../../../contracts/api.ts';
import type { ReadyPlan } from '../../../../../contracts/board.ts';
import type { ProjectWorkflow, ProjectWorkflowsResponse, WorkflowsResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { plural } from '../../../shared/format.ts';
import { CAPABILITIES_PATH } from '../../../shared/capabilities.ts';
import { TONE_TEXT, type Tone } from '../../../shared/status.ts';
import { toastError } from '../../../shared/toast.tsx';
import { Bay, Bidi, Button, cx, When } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { RunItems } from '../runs/items/RunItems.tsx';
import { useMapNodes } from '../project-run/useMapNodes.ts';
import { RunsInProjectHelp } from './RunsInProjectHelp.tsx';
import { UseWorkflowDialog } from './UseWorkflowDialog.tsx';
import { useProjectNames } from './useProjectNames.ts';

const ENDED: Record<string, { word: string; tone: Tone }> = {
  finished: { word: 'finished', tone: 'ok' }, failed: { word: 'failed', tone: 'bad' }, cancelled: { word: 'was cancelled', tone: 'neutral' },
};
const ORDER: Record<ProjectWorkflow['role'], number> = { cards: 0, items: 1, once: 2, 'per-item': 3 };
const POLL_MS = 15_000;

function what(w: ProjectWorkflow): string {
  const through = w.steps.length ? `, each through ${w.steps.join(' → ')},` : '';
  if (w.role === 'cards') return `Takes the cards that are ready on the Board${through} and puts each one In review for you.`;
  if (w.role === 'items') return `Goes over a list of items${through} one run for each.`;
  if (w.role === 'per-item') return `Runs for one card at a time. ${w.partOf ?? 'A loop'} starts it for each card, so you do not run it here.`;
  return 'Runs once in this project each time you start it.';
}

function State({ word, tone }: { word: string; tone: Tone }) {
  return <span className={cx('inline-flex items-center gap-1.5 text-note', TONE_TEXT[tone])}><span aria-hidden className="size-1.5 rounded-full bg-current" />{word}</span>;
}

function Row({ w, projectId, ready, canRun, onChanged }: { w: ProjectWorkflow; projectId: string; ready: number | null; canRun: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const running = w.openRunId;
  const nodes = useMapNodes(w.id, running);
  const runnable = w.role !== 'per-item' && canRun;
  const blocked = running ? 'It is running now.' : w.role === 'cards' && ready === 0 ? 'No card is ready yet.' : null;
  const start = async () => {
    setBusy(true);
    try { await api(`/api/workflows/${encodeURIComponent(w.id)}/runs`, { method: 'POST', body: { input: {}, projectId } }); onChanged(); } catch (e) { toastError('Did not start', e); } finally { setBusy(false); }
  };
  const ended = w.lastRun && ENDED[w.lastRun.status];
  return (
    <li data-linked-workflow={w.id} data-role={w.role} className="space-y-1.5 px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Bidi className="min-w-0 flex-1 text-item font-medium break-words">{w.name}</Bidi>
        {running ? <State word="Running" tone="live" /> : w.role === 'per-item' ? <State word="Used by the loop" tone="neutral" /> : <State word="Live" tone="ok" />}
        <span className="flex gap-2">
          {runnable && <Button icon={Play} busy={busy} disabled={blocked !== null} title={blocked ?? undefined} aria-label={`Run ${w.name}`} onClick={() => void start()}>Run</Button>}
          <Button tone="quiet" icon={Pencil} aria-label={`Open ${w.name} in the editor`} onClick={() => { window.location.hash = `/workflows/${encodeURIComponent(projectId)}/${encodeURIComponent(w.id)}`; }}>Edit</Button>
        </span>
      </div>
      <p className="text-note text-muted">{what(w)}</p>
      {w.role === 'cards' && !running && ready !== null && (
        <p className="text-note" data-ready={ready}>
          {ready > 0 ? <span className="text-ink">{plural(ready, 'card')} ready now.</span> : <span className="text-warn">No card is ready. A card is ready when it is in To do and every card it waits for is done.</span>}
        </p>
      )}
      {w.lastRun && (
        <p className="text-note text-muted">
          {running ? <>Started <When at={w.lastRun.at} /></> : <>Last run <span className={ended ? TONE_TEXT[ended.tone] : undefined}>{ended?.word ?? 'ended'}</span> <When at={w.lastRun.at} /></>}
        </p>
      )}
      {running && nodes.map((id) => <RunItems key={id} runId={running} nodeId={id} live />)}
    </li>
  );
}

export function ProjectLinks({ projectId }: { projectId: string }) {
  const all = useResource<WorkflowsResponse>('/api/workflows');
  const info = useResource<ProjectWorkflowsResponse>(`/api/projects/${encodeURIComponent(projectId)}/workflows`);
  const caps = useResource<CapabilitiesResponse>(CAPABILITIES_PATH).data;
  const { projects, nameOf } = useProjectNames();
  const [dialog, setDialog] = useState(false);
  const live = info.data?.workflows ?? [];
  const loops = live.some((w) => w.role === 'cards');
  const ready = useResource<ReadyPlan>(loops ? `/api/projects/${encodeURIComponent(projectId)}/board/start-ready?preview=1` : null);
  const anyRunning = live.some((w) => w.openRunId);
  const reload = useRef(() => {});
  reload.current = () => { void info.reload(); void ready.reload(); };
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => reload.current(), POLL_MS);
    return () => clearInterval(t);
  }, [anyRunning]);
  const can = (verb: string) => caps?.scopes.some((s) => s.resources.workflows?.includes(verb)) ?? false;
  const list = all.data?.workflows ?? [];
  const drafts = list.filter((w) => w.projectId === projectId && !live.some((l) => l.id === w.id));
  const rows = [...live].sort((a, b) => ORDER[a.role] - ORDER[b.role]);
  const readyCount = ready.data ? ready.data.start.length + ready.data.more : null;
  const name = nameOf(projectId) ?? (projects.length ? projectId : '…');
  const changed = () => { void info.reload(); void ready.reload(); void all.reload(); };
  if (!all.data || !info.data) return null;
  return (
    <section aria-labelledby="pl-title" data-project-links className="space-y-3">
      <Bay title={<span id="pl-title">Workflows in this project</span>} count={rows.length + drafts.length}
        sub={loops ? 'Put cards in To do, press Run on the loop, and each card comes back In review for you to merge.' : 'A project can use any number of workflows; each workflow runs in one project.'}
        action={can('change') && <Button tone="quiet" icon={Plus} data-use-workflow onClick={() => setDialog(true)}>Use a workflow here</Button>}
        empty="No workflow runs in this project yet. Use an existing one or start a new one here.">
        <ul className="divide-y divide-rule">
          {rows.map((w) => <Row key={w.id} w={w} projectId={projectId} ready={readyCount} canRun={can('run')} onChanged={changed} />)}
          {drafts.map((w) => (
            <li key={w.id} data-linked-workflow={w.id} data-role="draft" className="space-y-1.5 px-3 py-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Bidi className="min-w-0 flex-1 text-item font-medium break-words">{w.name}</Bidi>
                <State word={w.publishedVersionId ? 'Switched off' : 'Draft'} tone="neutral" />
                <Button tone="quiet" icon={Pencil} aria-label={`Open ${w.name} in the editor`} onClick={() => { window.location.hash = `/workflows/${encodeURIComponent(projectId)}/${encodeURIComponent(w.id)}`; }}>Edit</Button>
              </div>
              <p className="text-note text-muted">{w.publishedVersionId ? 'Switched off: turn it on in the editor before it runs.' : 'Not published yet: publish it in the editor before it runs.'}</p>
            </li>
          ))}
        </ul>
      </Bay>
      <RunsInProjectHelp />
      <UseWorkflowDialog open={dialog} projectId={projectId} projectName={name} candidates={list.filter((w) => w.projectId !== projectId)} nameOf={nameOf} onClose={() => setDialog(false)} onBound={changed} />
    </section>
  );
}
