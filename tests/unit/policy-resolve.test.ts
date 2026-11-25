import { describe, expect, it } from 'vitest';
import { parsePolicyPatch, resolvePolicy, settingsPolicy, type PolicyLayer } from '../../server/src/features/access/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const at = (level: PolicyLayer['level'], policy: PolicyLayer['policy']): PolicyLayer => ({ level, policy });

describe('the effective policy (AC-1: a lower level never loosens a higher one)', () => {
  it('egress allow-lists intersect, deny-lists unite, and a level with no list leaves the one above', () => {
    const p = resolvePolicy([at('scope', { egressHosts: { allow: ['a.test', 'b.test'], deny: ['x.test'] } }), at('project', { egressHosts: { allow: ['b.test', 'c.test'], deny: ['y.test'] } }), at('persona', { egressHosts: { allow: null } })]);
    expect(p.egressHosts).toEqual({ allow: ['b.test'], deny: ['x.test', 'y.test'] });
  });

  it('AC-5: a project allow-list cannot add a host outside its scope list', () => {
    expect(resolvePolicy([at('scope', { egressHosts: { allow: ['api.example.test'] } }), at('project', { egressHosts: { allow: ['api.example.test', 'evil.test'] } })]).egressHosts.allow).toEqual(['api.example.test']);
    expect(resolvePolicy([at('scope', { egressHosts: { allow: [] } }), at('project', { egressHosts: { allow: ['evil.test'] } })]).egressHosts.allow).toEqual([]);
  });

  it('the monthly cap takes the lowest set value, and null sets nothing', () => {
    expect(resolvePolicy([at('organisation', { monthlyUsdCap: 50 }), at('project', { monthlyUsdCap: 80 }), at('persona', { monthlyUsdCap: null })]).monthlyUsdCap).toBe(50);
    expect(resolvePolicy([at('organisation', { monthlyUsdCap: 50 }), at('project', { monthlyUsdCap: 20 })]).monthlyUsdCap).toBe(20);
  });

  it('allowed models intersect; denied tiers and approval lists unite', () => {
    const p = resolvePolicy([at('scope', { allowedModels: ['m1', 'm2'], deniedTiers: ['network'], approvalRequired: ['push'] }), at('persona', { allowedModels: ['m2', 'm3'], deniedTiers: ['shell'], approvalRequired: ['deploy'] })]);
    expect(p.allowedModels).toEqual(['m2']);
    expect(p.deniedTiers).toEqual(['network', 'shell']);
    expect(p.approvalRequired).toEqual(['push', 'deploy']);
  });

  it('the data guard stays on and blocking once any level says so', () => {
    const p = resolvePolicy([at('settings', { dataGuard: { on: true, mode: 'block' } }), at('project', { dataGuard: { on: false, mode: 'warn' } })]);
    expect(p.dataGuard).toEqual({ on: true, mode: 'block' });
  });

  it('applies levels in their own order, whatever order they come in', () => {
    expect(resolvePolicy([at('project', { monthlyUsdCap: 80 }), at('organisation', { monthlyUsdCap: 90, locked: ['monthlyUsdCap'] })]).monthlyUsdCap).toBe(90);
  });
});

describe('locks and defaults', () => {
  it('AC-2: a locked key keeps the locking level value and ignores every level below', () => {
    const p = resolvePolicy([at('organisation', { allowedModels: ['m1', 'm2'], monthlyUsdCap: 100, locked: ['allowedModels', 'monthlyUsdCap'] }), at('project', { allowedModels: ['m1'], monthlyUsdCap: 10 })]);
    expect(p.allowedModels).toEqual(['m1', 'm2']);
    expect(p.monthlyUsdCap).toBe(100);
    expect(p.locked).toEqual(['allowedModels', 'monthlyUsdCap']);
  });

  it('AC-4: with nothing stored, the policy is what the settings give today', () => {
    const config = loadConfig({ ...isolatedEnv(tempDir('policy-defaults')), ACC_PROJECT_BUDGET_USD_PER_MONTH: '40', ACC_DATA_GUARD_MODE: 'warn' });
    expect(resolvePolicy([at('settings', settingsPolicy(config))])).toEqual({ egressHosts: { allow: null, deny: [] }, monthlyUsdCap: 40, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: true, mode: 'warn' }, locked: [] });
    expect(resolvePolicy([at('settings', settingsPolicy(loadConfig(isolatedEnv(tempDir('policy-zero')))))]).monthlyUsdCap).toBeNull();
  });

  it('refuses unknown keys and bad values instead of ignoring them', () => {
    expect(() => parsePolicyPatch({ egress: [] })).toThrow(/Unknown policy keys: egress/);
    expect(() => parsePolicyPatch({ deniedTiers: ['root'] })).toThrow(/not root/);
    expect(() => parsePolicyPatch({ monthlyUsdCap: -1 })).toThrow(/0 or more/);
    expect(() => parsePolicyPatch({ locked: ['nope'] })).toThrow(/not nope/);
    expect(parsePolicyPatch({ egressHosts: { allow: ['API.Example.test'] } })).toEqual({ egressHosts: { allow: ['api.example.test'] } });
  });
});
