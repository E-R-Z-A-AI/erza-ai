import type { HomeAttention } from '../../../../contracts/api.ts';
import { Bidi, Button } from '../../shared/ui.tsx';

// Kit notes from the projects: worth a look, not decisions, so they stay out of the Inbox count.
export function ProjectNotes({ attention, onGo }: { attention: HomeAttention[]; onGo: (view: string, projectId?: string | null) => void }) {
  if (!attention.length) return null;
  return (
    <section aria-labelledby="home-notes" className="space-y-1">
      <h2 id="home-notes" className="text-meta text-faint">Also in your projects</h2>
      <ul className="space-y-0.5">
        {attention.map((a, i) => (
          <li key={`${a.projectId}:${i}`} className="flex flex-wrap items-center gap-x-2 text-body">
            <Bidi className="font-medium text-ink">{a.projectName}</Bidi>
            <Bidi className="min-w-0 flex-1 basis-48 text-muted">{a.text}</Bidi>
            <Button tone="quiet" onClick={() => onGo('overview', a.projectId)} aria-label={`Open ${a.projectName}`}>Open</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
