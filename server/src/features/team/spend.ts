import { isActiveSession, type SessionRecord } from '../../../../contracts/api.ts';

export const spentOf = (s: SessionRecord | undefined): number => (s?.events ?? []).reduce((sum, e) => sum + (e.kind === 'result' && typeof e.costUsd === 'number' ? e.costUsd : 0), 0);

// What a team step holds of its run budget: a running child holds its reservation until it settles, then counts what it spent.
export const heldOf = (lead: SessionRecord, children: Pick<SessionRecord, 'id' | 'status'>[], session: (id: string) => SessionRecord | undefined, reserve: number | null): number =>
  children.reduce((sum, c) => { const spent = spentOf(session(c.id)); return sum + (isActiveSession(c.status) && reserve !== null ? Math.max(spent, reserve) : spent); }, spentOf(lead));
