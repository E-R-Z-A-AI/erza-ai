import type { ScheduleOutcome, SessionRecord } from '../../../../contracts/api.ts';

// The draft is the session's final text; a failure is summarised by what went wrong.
export function runOutcome(r: SessionRecord): { outcome: ScheduleOutcome; text: string } {
  const result = r.events.findLast((e) => e.kind === 'result');
  const lastText = r.events.findLast((e) => e.kind === 'text');
  const finalText = (result?.kind === 'result' ? result.text : undefined) ?? (lastText?.kind === 'text' ? lastText.text : '');
  if (r.status === 'completed') return { outcome: 'passed', text: finalText || 'Finished without a final text.' };
  if (r.status === 'cancelled') return { outcome: 'cancelled', text: 'The session was cancelled.' };
  if (r.status === 'interrupted') return { outcome: 'cancelled', text: 'The app stopped while the session ran.' };
  if (r.status === 'limited') {
    const stop = r.events.findLast((e) => e.kind === 'status' && e.status === 'limited');
    return { outcome: 'limited', text: (stop?.kind === 'status' ? stop.message : undefined) ?? 'Stopped at its limit.' };
  }
  const error = r.events.findLast((e) => e.kind === 'error');
  return { outcome: 'failed', text: (error?.kind === 'error' ? error.message : finalText) || 'The session failed.' };
}
