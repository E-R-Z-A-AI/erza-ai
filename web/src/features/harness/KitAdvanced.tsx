import { ChevronRight, RefreshCw } from 'lucide-react';
import type { KitChangesResponse, KitCommit, KitPlanAction, KitPlanResponse, KitState, OverviewResponse } from '../../../../contracts/api.ts';
import { Bidi, Button, Facts, Notice, Output, Panel, StateCell, StateText, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { kitProjectLook, PLAN } from './looks.ts';

const ORDER: KitPlanAction[] = ['replace', 'add', 'merge', 'same', 'keep'];

function Commits({ commits, empty }: { commits: KitCommit[]; empty: string }) {
  if (!commits.length) return <p className="px-4 py-3 text-body text-muted">{empty}</p>;
  return (
    <ol className="divide-y divide-rule">
      {commits.map((c) => (
        <li key={c.hash} className="grid grid-cols-[4.5rem_6rem_minmax(0,1fr)] items-baseline gap-3 px-4 py-2 max-sm:grid-cols-[4.5rem_minmax(0,1fr)]">
          <span className="font-mono text-note text-faint">{c.hash}</span>
          <span className="text-meta text-muted tabular-nums max-sm:hidden">{c.date}</span>
          <Bidi className="min-w-0 text-body break-words">{c.subject}</Bidi>
        </li>
      ))}
    </ol>
  );
}

function Plan({ projectId }: { projectId: string }) {
  const { data, error } = useResource<KitPlanResponse>(`/api/projects/${projectId}/kit-plan`);
  return (
    <Panel title={<>What <code>install.ps1 -Update</code> would do</>} label="Update plan">
      <div className="space-y-2 p-4">
        {error && <Notice tone="bad" title="Could not work out the update">{error}</Notice>}
        {!data && !error && <div className="text-body text-muted" role="status">Comparing with the kit…</div>}
        {data && !data.known && <Notice tone="warn" title="Unknown">{data.reason}</Notice>}
        {data?.layout === 'earlier' && <Notice tone="warn" title="Earlier layout">The installer first moves this project's rows and config from <code>.claude/</code> to <code>.agents/harness/</code>, then updates.</Notice>}
        {data?.known && ORDER.map((action) => {
          const files = data.files.filter((f) => f.action === action);
          if (!files.length) return null;
          const look = PLAN[action];
          return (
            <details key={action} open={action === 'replace' || action === 'add'} className="group rounded-box border border-rule">
              <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 select-none hover:bg-raised">
                <ChevronRight aria-hidden className="size-3.5 text-faint transition-transform group-open:rotate-90 rtl:-scale-x-100" />
                <StateText look={look} /><span className="text-meta text-faint tabular-nums">{files.length}</span>
                <span className="min-w-0 truncate text-meta text-muted max-sm:hidden">{look.note}</span>
              </summary>
              <ul className="space-y-0.5 border-t border-rule px-3 py-2">{files.map((f) => <li key={f.path} className="font-mono text-meta break-all">{f.path}</li>)}</ul>
            </details>
          );
        })}
        {data?.known && <p className="text-meta text-faint">It also rewrites <code>.claude/harness-kit.version</code> and adds its two run-output lines to <code>.gitignore</code> when missing. Nothing is committed.</p>}
      </div>
    </Panel>
  );
}

export function KitAdvanced({ projectId, state, overview, onReload, reloading }: { projectId: string; state: KitState; overview: OverviewResponse; onReload: () => void; reloading: boolean }) {
  const { data, error } = useResource<KitChangesResponse>('/api/kit/changes');
  const mine = data?.projects.find((p) => p.id === projectId) ?? null;
  const report = overview.report;
  return (
    <section aria-label="Advanced" className="space-y-5">
      {error && <Notice tone="bad" title="Could not read the kit source">{error}</Notice>}
      {data && !data.kit.available && <Notice tone="warn" title="Agent Harness Kit not found">{data.kit.error}</Notice>}
      <Panel title="Source and version" label="Kit source">
        <div className="p-4">
          <Facts rows={[
            ['Source', !data ? '…' : data.kit.builtIn ? <span key="d">Built into ERZA (version <span className="font-mono text-note">{data.kit.version ?? 'unknown'}</span>)</span>
              : <span key="d"><span className="font-mono text-note break-all"><Bidi>{data.kit.dir}</Bidi></span> <span className="text-meta text-muted">(ACC_KIT_DIR)</span></span>],
            ['Source version', <span key="v" className="font-mono text-note">{data?.kit.version ?? 'unknown'}</span>],
            ['Installed', <span key="i" className="font-mono text-note">{state.stamp ?? 'no stamp'}{state.installedOn && <span className="ms-2 font-sans text-meta text-muted">on {state.installedOn}</span>}</span>],
            ['Compared', mine ? <StateCell key="s" look={kitProjectLook(mine)} size="sm" /> : '…'],
            ['Changelog', data?.changelog ? <span key="c" className="font-mono text-note">{data.changelog.path}</span> : 'None; the kit\'s commit log is the record'],
          ]} />
        </div>
      </Panel>
      {mine && mine.since.length > 0 && (
        <Panel title="Kit changes since this install"><Commits commits={mine.since} empty="" /></Panel>
      )}
      <Plan projectId={projectId} />
      <Panel title="Recent kit source changes"><Commits commits={data?.commits ?? []} empty={data ? "The kit's commit log could not be read." : 'Reading…'} /></Panel>
      <Panel title="Kit report" label="Kit report" action={<Button icon={RefreshCw} busy={reloading} onClick={onReload}>Refresh</Button>}>
        <div className="space-y-3 p-4">
          {overview.reportError && <Notice tone="bad" title="The kit report could not be read">{overview.reportError}</Notice>}
          {!report && !overview.reportError && <p className="text-body text-muted">Not read yet.</p>}
          {report && (
            <>
              <p className="text-meta text-faint">Read <When at={overview.reportAt} />; kit {report.kit ?? 'unknown'}; branch {report.branch ?? 'none'} at <span className="font-mono">{report.head ?? '—'}</span>.</p>
              {([['Doctor errors', report.doctor.errors], ['Doctor warnings', report.doctor.warnings]] as const).map(([title, items]) => (
                <div key={title}>
                  <h3 className="text-meta font-semibold text-muted">{title} <span className="font-normal text-faint">{items.length}</span></h3>
                  {items.length > 0 && <ul className="mt-1 space-y-0.5 text-note">{items.map((e, i) => <li key={i}><Bidi>{e}</Bidi></li>)}</ul>}
                </div>
              ))}
              <div className="overflow-x-auto rounded-box border border-rule" tabIndex={0}>
                <table className="w-full text-start text-note">
                  <thead className="bg-sunk text-faint"><tr><th scope="col" className="px-3 py-1.5 text-start">Hook</th><th scope="col" className="px-3 py-1.5 text-start">Event</th><th scope="col" className="px-3 py-1.5 text-start">Claude</th><th scope="col" className="px-3 py-1.5 text-start">Codex</th></tr></thead>
                  <tbody className="divide-y divide-rule">{report.hooks.map((h) => (
                    <tr key={`${h.script}:${h.event}`}><td className="px-3 py-1.5 font-mono">{h.script}</td><td className="px-3 py-1.5">{h.event}</td><td className="px-3 py-1.5">{h.claude ? 'wired' : 'not wired'}</td><td className="px-3 py-1.5">{h.codex ? 'wired' : 'not wired'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              <Output label="Raw report (JSON)" text={JSON.stringify(report, null, 2)} />
            </>
          )}
        </div>
      </Panel>
      <p className="text-meta text-faint">File fingerprints (size and the start of each file's SHA-256) show beside the files below in this view.</p>
    </section>
  );
}
