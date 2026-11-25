import { Archive, Download, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HarnessLayout, KitReplacePlan, KitSource, Operation, OperationName } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { saveDraft } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, Details, NextStep, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

// A project records "<describe> <date>"; the kit's own describe is the comparable part.
export const stampVersion = (stamp: string | null) => stamp?.split(/\s+/)[0] ?? null;

// offer: shown on a general project as one line first, since most folders that are not code never need the kit.
// brief: an update or repair waits as one line, below the project's own state.
// opened: the one-line notice lives elsewhere (KitUpdateChip) and this panel appears once it was asked for.
// repair: a guard is off; an update merges the kit's wiring back even when the version is current.
export function KitPanel({ projectId, layout, installed, git, onChanged, onSessions, offer = false, brief = false, repair = false, opened }: {
  projectId: string; layout: HarnessLayout; installed: string | null; git: boolean; onChanged: () => void | Promise<void>; onSessions?: () => void; offer?: boolean; brief?: boolean; repair?: boolean; opened?: boolean;
}) {
  const kit = useResource<KitSource>('/api/kit').data;
  const [confirming, setConfirming] = useState<OperationName | null>(null);
  const [run, setRun] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(!offer && !(brief && layout !== 'none'));
  useEffect(() => { if (opened) setOpen(true); }, [opened]);
  const op = layout === 'none' ? 'install-kit' : 'update-kit';
  const differs = !!kit?.version && stampVersion(installed) !== kit.version;
  const shown = !!kit?.available && open && (layout === 'none' || differs);
  const plan = useResource<KitReplacePlan>(shown ? `/api/projects/${projectId}/kit/replace-plan` : null);
  const found = plan.data?.found ?? [];
  const broken = (plan.data?.mentions ?? []).filter((m) => m.runs);
  const stale = (plan.data?.mentionsTotal ?? 0) - broken.length;

  useEffect(() => {
    if (run?.status !== 'running') return;
    const timer = setInterval(async () => {
      try {
        const next = (await api<{ operation: Operation }>(`/api/operations/${run.id}`)).operation;
        setRun(next);
        if (next.status !== 'running') { await onChanged(); await plan.reload(); }
      } catch (e) { setError((e as Error).message); }
    }, settings.operationPollMs);
    return () => clearInterval(timer);
  }, [run, onChanged, plan.reload]);

  const start = async (which: OperationName) => {
    setError(null);
    try {
      const r = await api<{ operation: Operation }>(`/api/projects/${projectId}/operations`, { method: 'POST', body: { op: which, confirm: true } });
      setRun(r.operation); setConfirming(null);
    } catch (e) { setError((e as Error).message); }
  };

  if (!kit) return null;
  // A folder that is not code has no use for a warning about a kit it never asked for.
  if (!kit.available) return offer ? null : <Notice tone="warn" title="Agent Harness Kit not found">{kit.error}</Notice>;
  if (layout !== 'none' && !differs && !repair && !run) return null;
  const fixing = repair && layout !== 'none' && !differs;
  const replacing = run?.op === 'replace-kit';

  if (!open && layout !== 'none' && opened !== undefined) return null;
  if (!open && layout !== 'none') return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note text-muted">
      <RefreshCw aria-hidden className="size-4 shrink-0 text-faint" />
      <span>{fixing ? "Some of the kit's guards are off here." : <>A newer Agent Harness Kit is ready: <code>{stampVersion(installed) ?? 'unknown'}</code> to <code>{kit.version}</code>.</>}</span>
      <Button onClick={() => setOpen(true)}>{fixing ? 'Put the guards back…' : 'Update the kit…'}</Button>
    </div>
  );
  if (!open) return (
    <div className="flex flex-wrap items-center justify-between gap-2 surface rounded-panel px-4 py-3 text-note">
      <span className="text-muted">Is this folder a code project? The Agent Harness Kit gives its agent chats working rules, guarded edits and recorded verification.</span>
      <Button icon={Download} onClick={() => setOpen(true)}>Set it up as a software project…</Button>
    </div>
  );
  const busy = run?.status === 'running';
  const initSession = () => { saveDraft(projectId, '/harness-init'); onSessions?.(); };
  return (
    <Panel label="Agent Harness Kit" title={layout === 'none' ? 'Add the Agent Harness Kit' : fixing ? 'A guard is off' : 'A newer Agent Harness Kit is available'}>
      <div className="space-y-3 p-4 text-body">
        <p className="max-w-[80ch] text-ink">
          {layout === 'none'
            ? 'Gives every agent chat here the same working rules: what to read first, guarded edits, notes on open work, and checks that record their evidence.'
            : fixing ? "Some of the kit's guards are not switched on for every agent here. Updating the kit puts them back; nothing you filled in changes."
              : <>A newer version of the kit is ready: <code>{stampVersion(installed) ?? 'unknown'}</code> to <code>{kit.version}</code>.</>}
        </p>
        {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
        {run && run.status !== 'running' && (
          <Notice tone={run.status === 'passed' ? 'ok' : 'bad'} title={run.status === 'passed' ? (replacing ? 'Replaced' : layout === 'none' ? 'Installed' : 'Updated') : 'The installer did not finish'}>
            {run.status === 'passed' && replacing && <p className="mb-1"><Bidi>{run.message}</Bidi>. Its ARCHIVE.md says how to restore it.</p>}
            {run.status === 'passed' ? <>The index is being rebuilt and the report loaded. Next, a chat running <code>/harness-init</code> fills in what the kit needs to know about this project.{onSessions && <Button className="ms-2" size="md" onClick={initSession}>Start /harness-init</Button>}</> : run.message}
            {run.stderr && <pre className="mt-2 max-h-40 overflow-auto font-mono text-meta whitespace-pre-wrap">{run.stderr}</pre>}
          </Notice>
        )}
        {plan.error && <Notice tone="warn" title="Could not check for an earlier agent setup">{plan.error}</Notice>}
        {found.length > 0 && !busy && (
          <div className="space-y-2 rounded-panel border border-rule p-3">
            <p className="text-muted">This folder already carries an agent setup. Installing keeps it beside the kit; replacing moves exactly these into <code><Bidi>{plan.data?.archive}</Bidi>/</code>, with an ARCHIVE.md that says how to restore them. Nothing is deleted or committed.</p>
            <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-note">{found.map((f) => <li key={f}><Bidi>{f}</Bidi></li>)}</ul>
            {broken.length > 0 && (
              <Notice tone="warn" title={broken.length === 1 ? 'Something here runs a file that would be moved' : `${broken.length} places here run files that would be moved`}>
                <p>These will stop working after the replace until you point them at the new place or remove them:</p>
                <ul className="mt-1 space-y-0.5 font-mono text-note">{broken.map((m) => <li key={`${m.file}:${m.line}`}><Bidi path>{m.file}</Bidi> line {m.line} runs <Bidi path>{m.path}</Bidi></li>)}</ul>
              </Notice>
            )}
            {stale > 0 && <p className="text-note text-muted">{stale} other {stale === 1 ? 'place mentions' : 'places mention'} a path that would be moved; the archive's ARCHIVE.md lists them after the replace.</p>}
            {plan.data?.refusal && <Notice tone="warn" title="Not possible yet"><Bidi>{plan.data.refusal}</Bidi></Notice>}
            {confirming === 'replace-kit' ? (
              <Notice tone="warn" title="Confirm" action={<div className="flex gap-2"><Button tone="primary" onClick={() => void start('replace-kit')}>Replace and archive</Button><Button tone="quiet" onClick={() => setConfirming(null)}>Back</Button></div>}>
                Moves the {found.length} listed {found.length === 1 ? 'path' : 'paths'} into the archive folder, then installs the kit fresh. Nothing is committed.
              </Notice>
            ) : (
              <Button icon={Archive} disabled={!!plan.data?.refusal} onClick={() => setConfirming('replace-kit')}>Replace and archive the old setup…</Button>
            )}
          </div>
        )}
        {confirming === op ? (
          <Notice tone="warn" title="Confirm" action={<div className="flex gap-2"><Button tone="primary" busy={busy} onClick={() => void start(op)}>{layout === 'none' ? 'Install it' : 'Update it'}</Button><Button tone="quiet" onClick={() => setConfirming(null)}>Back</Button></div>}>
            Writes {layout === 'none' ? 'AGENTS.md, CLAUDE.md, .agents/, .claude/ and .codex/ in this folder; files that already exist are kept' : 'the kit engine under .claude/ and .codex/; AGENTS.md and .agents/ are kept'}. Nothing is committed.
          </Notice>
        ) : (
          <NextStep note={<>{layout === 'none' ? 'Needs PowerShell and Git' : 'Replaces the engine and keeps everything this repository filled in'}{layout === 'none' && !git ? '; this folder becomes a git repository first, with nothing committed' : ''}. You confirm before anything is written.</>}>
            <Button tone="primary" icon={layout === 'none' ? Download : RefreshCw} busy={busy} onClick={() => setConfirming(op)}>{busy ? 'Running the installer…' : layout === 'none' ? 'Install the kit…' : fixing ? 'Put the guards back…' : 'Update the kit…'}</Button>
          </NextStep>
        )}
        <Details>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-note sm:grid-cols-[auto_1fr]">
            {layout !== 'none' && <><dt className="text-faint">In this project</dt><dd className="font-mono">{stampVersion(installed) ?? 'version unknown'}</dd></>}
            <dt className="text-faint">{layout === 'none' ? 'Version' : 'Newest'}</dt><dd className="font-mono">{kit.version ?? 'version unknown'}</dd>
            <dt className="text-faint">Needs</dt><dd>PowerShell and Git on this machine.</dd>
          </dl>
          <p className="text-note text-muted">The kit lives in this project's own files (.agents, .claude and .codex) and works from there. {layout === 'none' ? 'Installing copies it in.' : 'An update replaces only its engine; what this project filled in stays.'}</p>
        </Details>
      </div>
    </Panel>
  );
}
