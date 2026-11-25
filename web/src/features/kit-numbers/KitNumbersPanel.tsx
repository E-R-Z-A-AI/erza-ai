import { FileText, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { KitGitCounts, KitNumbers, KitNumbersResponse, WeeklyReport, WeeklyReportsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Bidi, Button, Notice, Pending, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const SHOWN_SESSIONS = 8;
const usd = (n: number) => `$${n.toFixed(2)}`;
const share = (part: number, whole: number) => (whole ? ` (${Math.round((100 * part) / whole)}%)` : '');
const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

function Fact({ label, value, before }: { label: string; value: string; before?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-muted">{label}</dt>
      <dd className="text-body font-medium text-ink tabular-nums">{value}{before ? <span className="ms-2 text-meta font-normal text-faint">before the kit: {before}</span> : null}</dd>
    </div>
  );
}

const gitFacts = (g: KitGitCounts, b: KitGitCounts | null): [string, string, string | null][] => [
  ['Commits', String(g.commits), b ? String(b.commits) : null],
  ['With a Check: line', `${g.withCheck}${share(g.withCheck, g.commits)}`, b ? `${b.withCheck}${share(b.withCheck, b.commits)}` : null],
  ['Saying work was not run', `${g.notRun}${share(g.notRun, g.commits)}`, b ? `${b.notRun}${share(b.notRun, b.commits)}` : null],
  ['Fix-like', `${g.fixLike}${share(g.fixLike, g.commits)}`, b ? `${b.fixLike}${share(b.fixLike, b.commits)}` : null],
  ['Docs only', `${g.docsOnly}${share(g.docsOnly, g.commits)}`, b ? `${b.docsOnly}${share(b.docsOnly, b.commits)}` : null],
];

function ProjectNumbers({ p, report, onWrote }: { p: KitNumbers; report: WeeklyReport | null; onWrote: () => void }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const e = p.events;
  const write = async () => {
    setBusy(true);
    try { await api(`/api/projects/${encodeURIComponent(p.projectId)}/weekly-report`, { method: 'POST' }); setOpen(true); onWrote(); } catch (err) {
      toast({ title: 'No report written', detail: (err as Error).message });
    } finally { setBusy(false); }
  };
  return (
    <section aria-label={p.projectName} className="space-y-3 surface rounded-panel p-4 shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-heading font-semibold text-ink"><Bidi>{p.projectName}</Bidi></h3>
        {p.since && <span className="text-meta text-faint">since {p.since}</span>}
      </div>
      {p.problem && <Notice tone="warn" title="The kit's numbers are not available">{p.problem}</Notice>}
      {p.olderKit && <p className="text-meta text-muted">The kit here is older than 2.0 and records no numbers; only cost is shown. Updating the kit adds them.</p>}
      {e && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
          <Fact label="Gate blocks" value={String(e.gateBlocks)} />
          <Fact label="Blocks followed by a passing check" value={`${e.blocksThenPassed}${share(e.blocksThenPassed, e.gateBlocks)}`} />
          <Fact label="Checks run (passed / failed)" value={`${e.checks} (${e.checksPassed} / ${e.checksFailed})`} />
          <Fact label="Task accept (passed / failed)" value={`${e.acceptPassed} / ${e.acceptFailed}`} />
          <Fact label="Drift findings" value={String(e.driftFindings)} />
          <Fact label="Proposals (made / accepted / rejected)" value={`${e.proposalsCreated} / ${e.proposalsAccepted} / ${e.proposalsRejected}`} />
          <Fact label="Proposals waiting" value={String(p.proposalsWaiting)} />
          <Fact label="Commits the commit check refused" value={String(e.commitRefusals)} />
        </dl>
      )}
      {p.git && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-rule pt-3 sm:grid-cols-3">
          {gitFacts(p.git, p.baseline).map(([label, value, before]) => <Fact key={label} label={label} value={value} before={before} />)}
          {!p.baseline && <p className="col-span-full text-meta text-faint">No baseline recorded: run workflow metrics baseline once to compare with the weeks before the kit.</p>}
        </dl>
      )}
      <div className="space-y-1 border-t border-rule pt-3">
        <div className="text-meta font-medium text-muted">Agent chats: {p.cost.sessions.length}, {usd(p.cost.totalUsd)} by ccusage{p.cost.sessions.length > SHOWN_SESSIONS ? `; the latest ${SHOWN_SESSIONS} below` : ''}</div>
        {p.cost.sessions.length > 0 && (
          <ul className="space-y-0.5">
            {p.cost.sessions.slice(0, SHOWN_SESSIONS).map((s) => (
              <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 text-meta">
                <When at={s.lastActivity} className="text-faint" />
                <span className="text-muted">{s.agent}</span>
                <span className="font-medium text-ink tabular-nums">{usd(s.costUsd)}</span>
                <span className="text-faint tabular-nums">{tokens(s.inputTokens + s.cacheReadTokens + s.cacheCreationTokens)} in, {tokens(s.outputTokens)} out</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2 border-t border-rule pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-meta font-medium text-muted">Weekly report</span>
          {report ? <button type="button" className="text-meta text-live hover:underline" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Read'} the one of <When at={report.writtenAt} /></button> : <span className="text-meta text-faint">none yet</span>}
          <Button size="md" icon={FileText} busy={busy} onClick={() => void write()}>Write it now</Button>
        </div>
        {open && report && <Bidi as="div" className="max-w-[80ch] text-body whitespace-pre-wrap">{report.text}</Bidi>}
        {open && report && <p className="text-meta text-faint">Written by {report.model} from git and the kit's numbers; it is kept for you and never put into an agent's context.</p>}
      </div>
    </section>
  );
}

// What the kit recorded in each project, beside what ccusage says the sessions there cost.
export function KitNumbersPanel({ projectId = null, projectName = null }: { projectId?: string | null; projectName?: string | null }) {
  const scope = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const numbers = useResource<KitNumbersResponse>(`/api/kit-numbers${scope}`);
  const weekly = useResource<WeeklyReportsResponse>('/api/weekly-reports');
  const [fresh, setFresh] = useState(false);
  const refresh = async () => {
    setFresh(true);
    try { await api(`/api/kit-numbers?fresh=1${scope ? `&${scope.slice(1)}` : ''}`); await numbers.reload(); } finally { setFresh(false); }
  };
  if (!numbers.data) return <Pending error={numbers.error} failed="The kit's numbers did not load" onRetry={() => void numbers.reload()} label="Asking each project's kit and ccusage…" shape="rows" />;
  const d = numbers.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-[80ch] text-meta text-muted">Numbers from each project's own kit (workflow metrics report) and cost per chat from ccusage since {d.costFrom}{d.costAt ? <>, read <When at={d.costAt} /></> : null}. {d.unassignedSessions > 0 ? `${d.unassignedSessions} chat(s) ran outside every added project.` : ''}</p>
        <Button icon={RefreshCw} busy={fresh} onClick={() => void refresh()}>Read again</Button>
      </div>
      {d.costProblem && <Notice tone="warn" title="No cost this time">{d.costProblem}</Notice>}
      {d.projects.length === 0 && <p className="text-body text-muted">{projectId ? <>No kit numbers for <Bidi>{projectName ?? 'this project'}</Bidi> yet: run a check or accept a task, then read again.</> : 'No project has kit 2.0 numbers or costed chats yet.'}</p>}
      {d.projects.map((p) => <ProjectNumbers key={p.projectId} p={p} report={weekly.data?.reports.find((r) => r.projectId === p.projectId) ?? null} onWrote={() => void weekly.reload()} />)}
    </div>
  );
}
