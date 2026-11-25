import { ShieldAlert } from 'lucide-react';
import type { BrowserSessionView } from '../../../../contracts/browser.ts';
import { Bidi } from '../../shared/ui.tsx';

// The question itself is answered in the conversation that asked it, where the text the agent would type is shown too.
export function PendingCard({ session: s, onLeave }: { session: BrowserSessionView; onLeave?: () => void }) {
  if (!s.pending) return null;
  const href = s.owner.kind === 'session' ? `#/sessions/${encodeURIComponent(s.projectId)}/${encodeURIComponent(s.owner.id)}` : null;
  return (
    <div role="group" aria-label="The agent is waiting for your answer" className="flex items-start gap-2.5 rounded-panel bg-bubble px-3.5 py-3 ring-1 ring-warn/40 ring-inset">
      <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-body font-semibold">The agent is waiting for your answer on {s.pending.host}</div>
        <Bidi as="p" className="text-note break-words text-ink">{s.pending.summary}</Bidi>
        {href && <a href={href} onClick={onLeave} className="inline-flex min-h-[44px] items-center font-medium text-live underline">Answer in the conversation</a>}
      </div>
    </div>
  );
}
