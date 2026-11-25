import type { RiskTier } from '../../../../contracts/evidence.ts';
import type { Actor } from '../access/index.ts';
import { tierRank, type Role, type RolePolicy } from './roles.ts';

export interface ApprovalCheck {
  actor: Actor; role: Role | null; kind: 'tool-approval' | 'card-review' | 'merge'; tier: RiskTier;
  // Read from the server's originator record, never from the request.
  originators: readonly string[];
  projectMembers: number;
}
export type ApprovalVerdict = { ok: true; selfApproved: boolean } | { ok: false; code: 'role' | 'tier' | 'originator' | 'two-person'; reason: string };

const refuse = (code: Exclude<ApprovalVerdict, { ok: true }>['code'], reason: string): ApprovalVerdict => ({ ok: false, code, reason });
const ORIGINATOR_FROM: RiskTier = 'shell';

export function mayApprove(c: ApprovalCheck, policy: readonly RolePolicy[], twoPersonTier: RiskTier): ApprovalVerdict {
  if (c.actor.kind !== 'person' || c.role === null) return refuse('role', 'Only a person who belongs to this project may approve.');
  const row = policy.find((p) => p.role === c.role);
  if (!row || row.approveUpTo === null) return refuse('role', `A ${c.role} may not approve.`);
  const originator = c.originators.includes(c.actor.id);
  const overTier = tierRank(c.tier) > tierRank(row.approveUpTo);
  if (c.projectMembers === 1) {
    return overTier ? refuse('tier', `A ${c.role} may approve up to ${row.approveUpTo}.`) : { ok: true, selfApproved: originator };
  }
  if (c.kind === 'merge' || tierRank(c.tier) >= tierRank(twoPersonTier)) {
    if (originator) return refuse('two-person', 'This needs a second person: whoever started or sent back the work cannot approve it.');
    if (c.role !== 'owner' && c.role !== 'reviewer') return refuse('two-person', 'This needs a reviewer or an owner who did not start the work.');
  } else if (originator && (c.kind === 'card-review' || tierRank(c.tier) >= tierRank(ORIGINATOR_FROM))) {
    return refuse('originator', 'Whoever started or sent back the work cannot approve it.');
  }
  if (overTier) return refuse('tier', `A ${c.role} may approve up to ${row.approveUpTo}.`);
  return { ok: true, selfApproved: false };
}
