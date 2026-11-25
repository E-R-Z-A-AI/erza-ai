import type { ScheduleCadence, ScheduleJob } from '../../../../contracts/api.ts';
import { JOB_PROMPT } from './input.ts';
import type { ScheduleStore } from './store.ts';
import { machineZone } from './zone.ts';

export interface OwnJob { projectId: string; job: ScheduleJob; title: string; hour: number; enabled: boolean }

// An ERZA job only reads, so it is trusted from the start; the person still turns it off or edits it like any schedule.
export function ensureOwnJob(book: ScheduleStore, o: OwnJob): void {
  const cadence: ScheduleCadence = { kind: 'daily', at: `${String(o.hour).padStart(2, '0')}:00` };
  const now = new Date().toISOString();
  const trust = { at: now, sessionId: '' };
  const found = book.list().find((s) => s.projectId === o.projectId && s.job === o.job);
  if (!found) {
    const s = book.add({ projectId: o.projectId, title: o.title, prompt: JOB_PROMPT[o.job], providerId: '', mode: '', cadence, enabled: o.enabled, connections: [], timeZone: machineZone(), job: o.job, onlyChanges: true });
    book.update(s.id, { trust, lastDueAt: now });
    return;
  }
  const moved = JSON.stringify(found.cadence) !== JSON.stringify(cadence) || (o.enabled && !found.enabled);
  book.update(found.id, { cadence, enabled: o.enabled, trust: found.trust ?? trust, ...(moved ? { lastDueAt: now } : {}), ...(o.enabled && !found.enabled ? { consecutiveFailures: 0, disabledReason: undefined } : {}) });
}
