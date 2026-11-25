import type { SessionRecord } from '../../../../contracts/sessions.ts';

// A step a security rule refused, or a run ERZA's breaker stopped: the work may be fine, but nobody approves it past that.
export function guardStopsOf(record: Pick<SessionRecord, 'events' | 'breaker'>): string[] {
  const stops = record.events.flatMap((e) => (e.kind === 'approval' && e.state === 'denied' && e.decidedBy === 'floor' ? [`A security rule refused ${e.tool}${e.reason ? `: ${e.reason}` : '.'}`] : []));
  if (record.breaker) stops.push('ERZA stopped this session after repeated refusals.');
  return [...new Set(stops)];
}
