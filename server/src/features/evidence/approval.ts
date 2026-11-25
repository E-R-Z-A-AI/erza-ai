import type { EvidenceApproval, EvidenceCheck } from '../../../../contracts/api.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { DAY_MS } from '../../shared/time.ts';

const FILE = 'evidence-approvals.json';

export class ApprovalStore {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  private all(): Record<string, string> {
    return this.store.readJsonOrAside<Record<string, string>>(FILE, {}, isRecord);
  }

  get(sessionId: string): string | null { return this.all()[sessionId] ?? null; }

  set(sessionId: string, approved: boolean, now: Date): void {
    const all = this.all();
    if (approved) all[sessionId] = now.toISOString(); else delete all[sessionId];
    this.store.writeJson(FILE, all);
  }

  // Marks of sessions that no longer exist; returns how many were removed.
  prune(exists: (sessionId: string) => boolean): number {
    const all = this.all();
    const gone = Object.keys(all).filter((id) => !exists(id));
    if (!gone.length) return 0;
    for (const id of gone) delete all[id];
    this.store.writeJson(FILE, all);
    return gone.length;
  }
}

// Subjective work has nothing to check automatically, so only a person's mark turns this to pass.
export function approvalCheck(state: EvidenceApproval, endedAt: string, days: number, now: Date): EvidenceCheck {
  if (state.at) return { id: 'approval', verdict: 'pass', reason: `Approved by you on ${state.at.slice(0, 10)}.` };
  const waited = Math.floor((now.getTime() - Date.parse(endedAt)) / DAY_MS);
  return waited >= days
    ? { id: 'approval', verdict: 'warn', reason: `Nobody approved this output within ${days} days, so it counts as not approved. Nothing in it was checked automatically.` }
    : { id: 'approval', verdict: 'warn', reason: `Waiting for your approval; it lapses ${days} days after the session ended. Nothing in it was checked automatically.` };
}
