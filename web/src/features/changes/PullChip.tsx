import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, type LucideIcon } from 'lucide-react';
import type { PullResponse, PullState } from '../../../../contracts/changes.ts';
import { Bidi, StateText } from '../../shared/ui.tsx';
import type { StateLook } from '../../shared/status.ts';
import { useResource } from '../../shared/useResource.ts';

const look = (label: string, tone: StateLook['tone'], icon: LucideIcon): StateLook => ({ label, tone, icon });
const STATE: Record<PullState, StateLook> = {
  open: look('Open', 'ok', GitPullRequest),
  draft: look('Draft', 'neutral', GitPullRequestDraft),
  merged: look('Merged', 'live', GitMerge),
  closed: look('Closed', 'bad', GitPullRequestClosed),
};

const checksLine = (c: { passed: number; failed: number; pending: number }): string => {
  const total = c.passed + c.failed + c.pending;
  if (!total) return 'No checks';
  if (c.failed) return `${c.failed} of ${total} checks failing`;
  if (c.pending) return `${c.pending} of ${total} checks running`;
  return `All ${total} checks passed`;
};

export function PullChip({ projectId, branch }: { projectId: string; branch: string }) {
  const { data, error } = useResource<PullResponse>(`/api/projects/${projectId}/changes/pull?branch=${encodeURIComponent(branch)}`);
  const note = (text: string) => <p role="status" className="text-note text-muted">{text}</p>;
  if (error) return note('Pull requests could not be read right now.');
  if (!data) return note('Looking for the pull request…');
  if (data.status === 'unavailable') return note(data.note);
  if (data.status === 'none') return note(`No pull request for ${branch} yet`);
  const { pull } = data;
  return (
    <div aria-label="Pull request" role="group" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note">
      <StateText look={STATE[pull.state]} />
      {pull.url.startsWith('https://')
        ? <a href={pull.url} target="_blank" rel="noreferrer noopener" className="font-medium text-live hover:underline">#{pull.number} <Bidi>{pull.title}</Bidi></a>
        : <span className="font-medium">#{pull.number} <Bidi>{pull.title}</Bidi></span>}
      {pull.state !== 'closed' && pull.state !== 'merged' && <span className={pull.checks.failed ? 'text-bad' : 'text-muted'}>{checksLine(pull.checks)}</span>}
    </div>
  );
}
