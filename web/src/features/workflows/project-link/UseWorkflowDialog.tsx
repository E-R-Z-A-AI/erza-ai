import { useState } from 'react';
import type { WorkflowResponse, WorkflowSummary } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { toast, toastError } from '../../../shared/toast.tsx';
import { Button, Dialog, INPUT } from '../../../shared/ui.tsx';
import { isSystem } from '../types.ts';
import { bindProject, boundNote } from './bindProject.ts';

const SELECT = 'h-9 w-full rounded-[14px] border border-field bg-paper px-3 text-body text-ink';

export function UseWorkflowDialog({ open, projectId, projectName, candidates, nameOf, onClose, onBound }: {
  open: boolean; projectId: string; projectName: string; candidates: WorkflowSummary[]; nameOf: (id: string | undefined) => string | undefined; onClose: () => void; onBound: () => void;
}) {
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const list = candidates.filter((w) => !isSystem(w));
  const chosen = list.find((w) => w.id === pick);
  const link = async () => {
    setBusy(true);
    try { toast({ title: boundNote(await bindProject(pick, projectId), projectName) }); setPick(''); onBound(); onClose(); } catch (e) { toastError('Not linked', e); } finally { setBusy(false); }
  };
  const create = async () => {
    setBusy(true);
    try { window.location.hash = `/workflows/${encodeURIComponent(projectId)}/${(await api<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: name.trim(), projectId } })).workflow.id}`; } catch (e) { toastError('Not created', e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} title={`Use a workflow in ${projectName}`} onClose={onClose} actions={<Button tone="quiet" onClick={onClose}>Close</Button>}>
      <p>A project can use any number of workflows; each workflow runs in one project.</p>
      <div className="space-y-2">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Use an existing workflow
          <select className={SELECT} data-field="pick-workflow" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{list.length ? 'Choose a workflow' : 'No other workflows'}</option>
            {list.map((w) => <option key={w.id} value={w.id}>{w.name}{w.projectId ? ` (now in ${nameOf(w.projectId)})` : ''}</option>)}
          </select>
        </label>
        {chosen?.projectId && <p className="text-note text-warn">It runs in {nameOf(chosen.projectId)} now. Linking it here moves it: it stops running there.</p>}
        <Button tone="primary" disabled={!pick} busy={busy} onClick={() => void link()}>Run it in {projectName}</Button>
      </div>
      <form className="space-y-2 border-t border-rule pt-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create(); }}>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Or start a new one here
          <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Release notes" />
        </label>
        <Button type="submit" disabled={!name.trim()} busy={busy}>Create and open</Button>
      </form>
    </Dialog>
  );
}
