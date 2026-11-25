import { describe, expect, it } from 'vitest';
import { RISK_TIERS, type RiskTier } from '../../contracts/evidence.ts';
import type { Actor } from '../../server/src/features/access/index.ts';
import { DEFAULT_POLICY, mayApprove, mayChangeRole, mayEditCeiling, ROLES, tightenPolicy, type ApprovalCheck, type Role } from '../../server/src/features/members/index.ts';

const ana: Actor = { id: 'ana', kind: 'person', instance: 'local' };
const ben: Actor = { id: 'ben', kind: 'person', instance: 'local' };
const UP_TO: Record<Role, number> = { owner: 4, reviewer: 3, member: 1, viewer: -1 };
const check = (over: Partial<ApprovalCheck>): ApprovalCheck => ({ actor: ana, role: 'owner', kind: 'tool-approval', tier: 'read', originators: [], projectMembers: 3, ...over });
const approve = (over: Partial<ApprovalCheck>, twoPerson: RiskTier = 'external') => mayApprove(check(over), DEFAULT_POLICY, twoPerson);

describe('who may approve (spec 36)', () => {
  it('matches the default table for every role and tier when the approver did not start the work', () => {
    for (const role of ROLES) for (const [i, tier] of RISK_TIERS.entries()) {
      const verdict = approve({ role, tier });
      const allowed = i <= UP_TO[role];
      expect(verdict.ok, `${role} ${tier}`).toBe(allowed);
    }
    for (const kind of ['tool-approval', 'card-review', 'merge'] as const) for (const tier of RISK_TIERS) {
      expect(approve({ role: 'viewer', kind, tier }).ok).toBe(false);
      expect(approve({ role: 'viewer', kind, tier, projectMembers: 1 }).ok).toBe(false);
    }
  });

  it('refuses the originator a card review and a shell, network or external tool approval', () => {
    for (const tier of ['shell', 'network'] as const) expect(approve({ tier, originators: ['ana'] })).toMatchObject({ ok: false, code: 'originator' });
    expect(approve({ tier: 'external', originators: ['ana'] })).toMatchObject({ ok: false, code: 'two-person' });
    expect(approve({ kind: 'card-review', tier: 'read', originators: ['ana'] })).toMatchObject({ ok: false, code: 'originator' });
    expect(approve({ tier: 'write', originators: ['ana'] })).toEqual({ ok: true, selfApproved: false });
    expect(approve({ tier: 'shell', originators: ['ben', 'ana'] }).ok).toBe(false);
    expect(approve({ actor: ben, tier: 'shell', originators: ['ana'] }).ok).toBe(true);
  });

  it('lets the lone owner approve anything, marked self-approved', () => {
    for (const kind of ['tool-approval', 'card-review', 'merge'] as const) {
      expect(approve({ kind, tier: 'external', originators: ['ana'], projectMembers: 1 })).toEqual({ ok: true, selfApproved: true });
    }
    expect(approve({ tier: 'external', projectMembers: 1 })).toEqual({ ok: true, selfApproved: false });
    expect(approve({ tier: 'external', originators: ['ana'], projectMembers: 2 }).ok).toBe(false);
  });

  it('needs a second reviewer or owner for a merge and for the two-person tier', () => {
    expect(approve({ kind: 'merge', role: 'member', tier: 'read' })).toMatchObject({ ok: false, code: 'two-person' });
    expect(approve({ kind: 'merge', role: 'reviewer', tier: 'write', originators: ['ana'] })).toMatchObject({ ok: false, code: 'two-person' });
    expect(approve({ kind: 'merge', role: 'reviewer', tier: 'write', originators: ['ben'] })).toEqual({ ok: true, selfApproved: false });
    expect(approve({ role: 'member', tier: 'external' })).toMatchObject({ ok: false, code: 'two-person' });
    expect(approve({ role: 'reviewer', tier: 'external' })).toMatchObject({ ok: false, code: 'tier' });
    expect(approve({ role: 'owner', tier: 'external', originators: ['ben'] })).toEqual({ ok: true, selfApproved: false });
    expect(approve({ role: 'member', tier: 'write' }, 'write')).toMatchObject({ ok: false, code: 'two-person' });
    expect(approve({ role: 'reviewer', tier: 'network', originators: ['ana'] }, 'network')).toMatchObject({ ok: false, code: 'two-person' });
  });

  it('never lets an agent, an app or a person without a role approve', () => {
    for (const kind of ['agent', 'app', 'apikey'] as const) for (const tier of RISK_TIERS) {
      expect(approve({ actor: { ...ana, kind }, tier, projectMembers: 1 })).toMatchObject({ ok: false, code: 'role' });
    }
    expect(approve({ role: null, projectMembers: 1 })).toMatchObject({ ok: false, code: 'role' });
  });
});

describe('the project ceiling only lowers', () => {
  it('lowers a role and refuses raising, unknown roles and unknown tiers', () => {
    const lowered = tightenPolicy({ reviewer: 'write', member: null });
    expect(lowered.ok && lowered.policy.find((p) => p.role === 'reviewer')?.approveUpTo).toBe('write');
    expect(lowered.ok && lowered.policy.find((p) => p.role === 'member')?.approveUpTo).toBeNull();
    expect(tightenPolicy({ member: 'shell' }).ok).toBe(false);
    expect(tightenPolicy({ viewer: 'read' }).ok).toBe(false);
    expect(tightenPolicy({ admin: 'read' } as never).ok).toBe(false);
    expect(tightenPolicy({ member: 'everything' } as never).ok).toBe(false);
  });

  it('never yields a policy above the default table', () => {
    const options = [null, ...RISK_TIERS];
    for (const role of ROLES) for (const tier of options) {
      const result = tightenPolicy({ [role]: tier });
      if (!result.ok) continue;
      for (const row of result.policy) {
        const base = DEFAULT_POLICY.find((p) => p.role === row.role)!;
        expect(row.approveUpTo === null || RISK_TIERS.indexOf(row.approveUpTo) <= RISK_TIERS.indexOf(base.approveUpTo!)).toBe(true);
      }
    }
  });
});

describe('who may change members (spec 36 AC-8, spec 03 AC-3 and AC-4)', () => {
  const change = (over: Partial<Parameters<typeof mayChangeRole>[0]>) => mayChangeRole({ actor: ana, actorRole: 'owner', current: null, next: 'member', owners: 1, ...over });

  it('lets only an owner change roles, and nobody grant above their own', () => {
    for (const role of ROLES) expect(change({ next: role }).ok).toBe(true);
    for (const actorRole of ['reviewer', 'member', 'viewer'] as const) {
      for (const next of [...ROLES, null]) expect(change({ actorRole, current: actorRole, next })).toMatchObject({ ok: false, status: 403 });
    }
    expect(change({ actorRole: null })).toMatchObject({ ok: false, status: 404 });
    expect(change({ actor: { ...ana, kind: 'agent' } })).toMatchObject({ ok: false, status: 403 });
    expect(change({ next: 'admin' as never })).toMatchObject({ ok: false, status: 403 });
  });

  it('keeps the last owner', () => {
    expect(change({ current: 'owner', next: 'reviewer' })).toMatchObject({ ok: false, status: 409 });
    expect(change({ current: 'owner', next: null })).toMatchObject({ ok: false, status: 409 });
    expect(change({ current: 'owner', next: 'reviewer', owners: 2 }).ok).toBe(true);
    expect(change({ current: 'owner', next: 'owner' }).ok).toBe(true);
  });

  it('lets only an owner edit the ceiling', () => {
    expect(mayEditCeiling(ana, 'owner')).toBe(true);
    for (const role of ['reviewer', 'member', 'viewer', null] as const) expect(mayEditCeiling(ana, role)).toBe(false);
    expect(mayEditCeiling({ ...ana, kind: 'agent' }, 'owner')).toBe(false);
  });
});
