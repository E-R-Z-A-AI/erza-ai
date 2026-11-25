import { ListChecks } from 'lucide-react';
import { useContext, useState } from 'react';
import type { SessionEvent } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button } from '../../shared/ui.tsx';
import { RememberContext } from './RememberAction.tsx';

// Offered once per session on the card of a command the person keeps allowing in this project.
export function RuleOffer({ event, busy, onAlways }: { event: Extract<SessionEvent, { kind: 'approval' }>; busy: boolean; onAlways: () => void }) {
  const ctx = useContext(RememberContext);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offer = event.suggest;
  if (!offer || hidden) return null;
  const never = async () => {
    setError(null);
    try {
      await api(`/api/projects/${ctx!.projectId}/command-suggestions/declined`, { method: 'POST', body: { pattern: offer.pattern } });
      setHidden(true);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="space-y-1.5 border-t border-warn/30 pt-2.5 ps-6.5 text-note">
      <p>You have allowed this {offer.times} times here. Always allow <code className="rounded-cell bg-paper/60 px-1 break-all">{offer.pattern}</code> in this project?</p>
      <div className="flex flex-wrap gap-2">
        <Button icon={ListChecks} disabled={busy} onClick={onAlways}>Allow always</Button>
        <Button tone="quiet" onClick={() => setHidden(true)}>Not now</Button>
        {ctx && <Button tone="quiet" onClick={() => void never()}>Never suggest this</Button>}
      </div>
      {error && <p role="alert" className="text-meta text-bad">{error}</p>}
    </div>
  );
}
