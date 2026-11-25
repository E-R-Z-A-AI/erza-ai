import { useEffect, useState } from 'react';
import type { TrialMarkResponse, TrialSessionMark } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';
import { MarkControl } from './MarkControl.tsx';

// Under a finished session; shows nothing when the field trial is off, since its route is then gone.
export function SessionMark({ sessionId }: { sessionId: string }) {
  const { data } = useResource<TrialMarkResponse>(`/api/trial/marks/${encodeURIComponent(sessionId)}`);
  const [mark, setMark] = useState<TrialSessionMark | null>(null);
  useEffect(() => setMark(data?.mark ?? null), [data]);
  if (!data) return null;
  return (
    <section aria-label="Field trial" className="space-y-2 rounded-panel border border-dashed border-rule-strong px-4 py-3">
      <p className="text-note text-muted"><span className="font-semibold text-ink">Was this chat worth it?</span> Your mark stays on this computer and is counted on the Field trial page.</p>
      <MarkControl sessionId={sessionId} mark={mark} noteChars={data.noteChars} label="Mark this chat" onSaved={setMark} />
    </section>
  );
}
