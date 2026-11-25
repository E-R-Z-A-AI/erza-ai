import type { SessionSummary } from '../../../../contracts/api.ts';

export interface AgentActivity { runs: number; last: string | null; monthUsd: number | null }

// What an agent has done: its sessions, the latest, and what this calendar month cost where runtimes reported it.
export function agentActivity(sessions: SessionSummary[], profileIds: string | string[], now = new Date()): AgentActivity {
  const ids = [profileIds].flat();
  const mine = sessions.filter((s) => ids.includes(s.profileId ?? ''));
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const costs = mine.filter((s) => s.createdAt >= from && typeof s.costUsd === 'number').map((s) => s.costUsd as number);
  return {
    runs: mine.length,
    last: mine.reduce<string | null>((at, s) => (!at || s.updatedAt > at ? s.updatedAt : at), null),
    monthUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
  };
}
