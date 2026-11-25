import { ArrowRight } from 'lucide-react';
import type { TrialMarkRow } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { Bidi, ProjectMark, When } from '../../shared/ui.tsx';

export function SessionLine({ r, onGo }: { r: TrialMarkRow; onGo: (view: string, projectId?: string | null) => void }) {
  return (
    <button type="button" onClick={() => { openSessionNext(r.projectId, r.sessionId); onGo('sessions', r.projectId); }}
      className="group flex w-full min-w-0 max-w-full items-center gap-2 rounded-box text-start" title="Open this chat">
      <span className="min-w-0 flex-1">
        <Bidi line className="block truncate text-body text-ink group-hover:underline">{r.title || 'Untitled chat'}</Bidi>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta text-muted"><ProjectMark id={r.projectId} name={<Bidi>{r.projectName}</Bidi>} /><span>ended <When at={r.endedAt} /></span></span>
      </span>
      <ArrowRight aria-hidden className="size-4 shrink-0 text-faint group-hover:text-ink rtl:-scale-x-100" />
    </button>
  );
}
