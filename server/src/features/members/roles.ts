import { RISK_TIERS, type RiskTier } from '../../../../contracts/evidence.ts';

export const ROLES = ['owner', 'reviewer', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export type RoleAction = 'read' | 'cards' | 'agents' | 'settings';

export interface RolePolicy { role: Role; actions: readonly RoleAction[]; approveUpTo: RiskTier | null }

export const DEFAULT_POLICY: readonly RolePolicy[] = [
  { role: 'owner', actions: ['read', 'cards', 'agents', 'settings'], approveUpTo: 'external' },
  { role: 'reviewer', actions: ['read', 'cards', 'agents'], approveUpTo: 'network' },
  { role: 'member', actions: ['read', 'cards', 'agents'], approveUpTo: 'write' },
  { role: 'viewer', actions: ['read'], approveUpTo: null },
];

export const tierRank = (tier: RiskTier | null): number => (tier === null ? -1 : RISK_TIERS.indexOf(tier));
export const roleRank = (role: Role): number => ROLES.length - 1 - ROLES.indexOf(role);

export type RoleCeiling = Partial<Record<Role, RiskTier | null>>;
export type Tightened = { ok: true; policy: RolePolicy[] } | { ok: false; reason: string };

// A project's ceiling only lowers what a role may approve; a value above the table is refused, never clipped.
export function tightenPolicy(ceiling: RoleCeiling, base: readonly RolePolicy[] = DEFAULT_POLICY): Tightened {
  for (const role of Object.keys(ceiling)) if (!(ROLES as readonly string[]).includes(role)) return { ok: false, reason: `'${role}' is not a role.` };
  const policy: RolePolicy[] = [];
  for (const row of base) {
    if (!(row.role in ceiling)) { policy.push(row); continue; }
    const asked = ceiling[row.role] ?? null;
    if (asked !== null && !RISK_TIERS.includes(asked)) return { ok: false, reason: `'${String(asked)}' is not a risk tier.` };
    if (tierRank(asked) > tierRank(row.approveUpTo)) return { ok: false, reason: `A ${row.role} may approve up to ${row.approveUpTo ?? 'nothing'} at most; the ceiling cannot raise it.` };
    policy.push({ ...row, approveUpTo: asked });
  }
  return { ok: true, policy };
}
