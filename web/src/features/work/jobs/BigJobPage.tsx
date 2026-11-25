import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import type { BoardCardRow } from '../../../../../contracts/board.ts';
import { Meter, SplitBar } from '../../../shared/charts/index.ts';
import { ApiError } from '../../../shared/api.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { Bidi, Button, Dialog, INPUT, Notice, Skeleton, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { epicPath, type EpicResponse } from '../agileApi.ts';
import { boardApi } from '../boardApi.ts';
import { dollars } from '../estimateWords.ts';
import { CardLink, CostFigures, RoundChip, useCardCosts, useWorkLinks, WorkPage, workHref } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { jobLine, jobSplit, jobStateWords } from './jobWords.ts';

const GROUPS: { title: string; holds: (c: BoardCardRow) => boolean }[] = [
  { title: 'Waiting for you', holds: (c) => c.status === 'in_review' },
  { title: 'Working now', holds: (c) => c.status === 'in_progress' },
  { title: 'Not started', holds: (c) => c.status === 'todo' || c.status === 'backlog' || c.status === 'blocked' },
  { title: 'Approved', holds: (c) => c.status === 'done' },
];

export function BigJobPage({ project, id }: { project: ProjectListItem; id: string }) {
  const epic = useResource<EpicResponse>(epicPath(project.id, id));
  useLiveRefresh(['board-changed'], () => { void epic.reload(); });
  const costs = useCardCosts(project.id);
  const links = useWorkLinks(project.id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const prefix = prefixOf(project.name);
  const r = epic.data?.rollup;
  const back = { href: workHref(project.id, 'jobs'), label: 'Big jobs' };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); await epic.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const add = () => run(async () => { await boardApi.create(project.id, { title: text.trim(), parentId: id }); setText(''); });
  const close = (confirmOpen: boolean) => run(async () => {
    setAsk(null);
    try { await boardApi.done(project.id, id, confirmOpen); } catch (e) { if (e instanceof ApiError && e.code === 'open-children') { setAsk(e.message); return; } throw e; }
  });
  if (!r) return <WorkPage projectId={project.id} page="jobs" title="Big job" back={back}>{epic.error ? <Notice tone="bad" title="That big job could not be read" onRetry={() => void epic.reload()}>{epic.error}</Notice> : <Skeleton rows={3} />}</WorkPage>;
  const kids = epic.data!.children;
  const closed = r.status === 'done';
  const money = r.spend.estimateUsd;
  return (
    <WorkPage projectId={project.id} page="jobs" back={back} title={<Bidi>{r.title}</Bidi>}
      sub={<>{jobStateWords(r)}{r.specTitle && <>. Spec: <Bidi>{r.specTitle}</Bidi></>}</>}
      action={!closed && <Button tone={r.state === 'ready-to-close' ? 'primary' : 'default'} icon={Check} busy={busy} onClick={() => void close(false)}>Close big job</Button>}>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {ask && <Dialog open title="This big job still has open cards" onClose={() => setAsk(null)} actions={<><Button tone="quiet" onClick={() => setAsk(null)}>Not yet</Button><Button tone="primary" onClick={() => void close(true)}>Close it anyway</Button></>}><p>{ask}</p></Dialog>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <section aria-label="Progress" className="space-y-2">
            <SplitBar split={jobSplit(r)} label={r.title} />
            <p className="text-note text-muted">{jobLine(r)}. Criteria met {r.criteria.met} of {r.criteria.total}.</p>
          </section>
          {GROUPS.map((g) => {
            const rows = kids.filter(g.holds);
            return rows.length > 0 && (
              <section key={g.title} aria-label={g.title} className="space-y-1">
                <h2 className="text-body font-semibold">{g.title} <span className="font-normal text-faint">{rows.length}</span></h2>
                <ul className="divide-y divide-rule surface rounded-panel">
                  {rows.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-body">
                      <CardLink projectId={project.id} prefix={prefix} card={c} />
                      {links.round(c) && <RoundChip projectId={project.id} round={links.round(c)!} />}
                      <span className="ms-auto"><CostFigures cost={costs.get(c.id)} /></span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {kids.length === 0 && <p className="text-body text-muted">No cards yet.</p>}
          {!closed && (
            <form className="flex max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void add(); }}>
              <label className="min-w-0 flex-1"><span className="sr-only">Add a card to this big job</span>
                <input value={text} dir="auto" onChange={(e) => setText(e.target.value)} placeholder="Add a card" className={cx(INPUT, 'bidi')} />
              </label>
              <Button type="submit" icon={Plus} busy={busy} disabled={!text.trim()}>Add</Button>
            </form>
          )}
        </div>
        <aside aria-label="Money" className="space-y-3 surface rounded-panel p-4">
          <h2 className="text-body font-semibold">Money</h2>
          <Meter label="Money for this big job" rows={[{ label: 'Spent', value: r.spend.usd, limit: money, figure: `${dollars(r.spend.usd)}${money === null ? '' : ` of ${dollars(money)}`}`, over: money !== null && r.spend.usd > money ? `over by ${dollars(r.spend.usd - money)}` : null, none: `${dollars(r.spend.usd)} spent, no estimate` }]} />
          {r.spend.unknownRuns > 0 && <p className="text-note text-muted">{r.spend.unknownRuns} run{r.spend.unknownRuns === 1 ? '' : 's'} reported no cost.</p>}
        </aside>
      </div>
    </WorkPage>
  );
}
