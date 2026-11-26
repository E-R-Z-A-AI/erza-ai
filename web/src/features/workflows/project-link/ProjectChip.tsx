import { AlertTriangle, FolderKanban } from 'lucide-react';
import { useState } from 'react';
import type { ValidationIssue } from '../../../../../contracts/workflows.ts';
import { Bidi, Button, Dialog, cx } from '../../../shared/ui.tsx';
import { ProjectSelect } from '../details/dynamic/fields.tsx';
import { RunsInProjectHelp } from './RunsInProjectHelp.tsx';
import { useProjectNames } from './useProjectNames.ts';

const needs = (issues: ValidationIssue[]) => issues.some((i) => i.level === 'warning' && i.message.includes('Runs in project'));

export function ProjectChip({ projectId, issues, readOnly, onChange }: { projectId: string | undefined; issues: ValidationIssue[]; readOnly: boolean; onChange: (id: string | undefined) => void }) {
  const { nameOf } = useProjectNames();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const warn = !projectId && needs(issues);
  const Icon = warn ? AlertTriangle : FolderKanban;
  return (
    <>
      <span data-badge="project" data-missing={warn || undefined} className={cx('inline-flex min-w-0 max-w-[24ch] items-center gap-1.5 rounded-box px-2 py-0.5 text-note font-medium', warn ? 'bg-warn-soft text-warn' : 'bg-sunk text-muted')}>
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{projectId ? <>Project: <Bidi>{nameOf(projectId)}</Bidi></> : warn ? 'No project: a step needs one' : 'Any project'}</span>
      </span>
      {!readOnly && <Button tone="quiet" data-change-project onClick={() => { setPick(projectId ?? ''); setOpen(true); }}>{projectId ? 'Change project' : 'Choose project'}</Button>}
      <Dialog open={open} title="Runs in project" onClose={() => setOpen(false)}
        actions={<><Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button tone="primary" onClick={() => { onChange(pick || undefined); setOpen(false); }}>Save</Button></>}>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Project
          <ProjectSelect id="wf-chip-project" value={pick} empty="Any project (the run's own)" readOnly={false} onChange={setPick} />
        </label>
        <RunsInProjectHelp open />
      </Dialog>
    </>
  );
}
