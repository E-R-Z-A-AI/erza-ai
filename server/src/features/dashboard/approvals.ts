import { APPROVAL_DECIDERS, RISK_TIERS, type ApprovalDecider, type DashboardActivity, type DashboardCommand, type RiskTier } from '../../../../contracts/api.ts';
import { bucketOf, type Buckets } from './buckets.ts';
import type { SessionDigest } from './digest.ts';
import { spread } from './spread.ts';

// Decisions per bucket by who made them; the wait is from the ask to the person's answer, for requests a person answered.
// Commands asked of the person most often are the ones a rule would spare them.
export function approvalsSection(digests: SessionDigest[], b: Buckets, top: number): Omit<DashboardActivity['approvals'], 'from'> {
  const n = b.starts.length;
  const decided = Object.fromEntries(APPROVAL_DECIDERS.map((k) => [k, Array<number>(n).fill(0)])) as Record<ApprovalDecider, number[]>;
  const tiers = Object.fromEntries(RISK_TIERS.map((t) => [t, 0])) as Record<RiskTier, number>;
  const waits: number[] = [];
  const commands = new Map<string, DashboardCommand>();
  let dangerous = 0;
  for (const d of digests) {
    for (const a of d.approvals) {
      if (a.by === null || a.decidedAt === null) continue;
      const i = bucketOf(b, a.decidedAt);
      if (i < 0) continue;
      decided[a.by][i]++;
      tiers[a.tier]++;
      if (a.dangerous) dangerous++;
      if (a.askedAt === null) continue;
      if (a.by === 'person') waits.push(a.decidedAt - a.askedAt);
      if (!a.command) continue;
      const key = `${d.projectId}\u0000${a.command}`;
      const c = commands.get(key) ?? { command: a.command, projectId: d.projectId, asked: 0, allowed: 0 };
      c.asked++;
      if (a.allowed) c.allowed++;
      commands.set(key, c);
    }
  }
  const asked = [...commands.values()].sort((x, y) => y.asked - x.asked || x.command.localeCompare(y.command)).slice(0, top);
  return { decided, tiers, dangerous, wait: spread(waits), commands: asked };
}
