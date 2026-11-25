import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PolicyPatch, RoutingLevel } from '../../contracts/api.ts';
import { harness } from '../support/routing.ts';

const ctx = (h: ReturnType<typeof harness>, tiers = ['light', 'standard', 'strong', 'frontier']) => ({ profileIds: new Set(['claude:sonnet']), effortProfiles: new Set(h.config.effortProfiles.map((p) => p.id)), availableTiers: new Set(tiers), myRulesMax: h.config.routingMyRulesMax, ruleTextChars: h.config.routingRuleTextChars, instructionsMaxChars: h.config.routingInstructionsMaxChars });
const save = (h: ReturnType<typeof harness>, level: RoutingLevel, id: string | null, patch: PolicyPatch, confirmed = false, tiers?: string[]) => h.policy.save(level, id, patch, ctx(h, tiers), confirmed);
const rule = (e: unknown) => (e as { rule: string }).rule;
const refused = (fn: () => unknown) => { try { fn(); } catch (e) { return rule(e); } return null; };

describe('policy validation', () => {
  const h = harness();
  it('V1: a tier that does not exist, and the count of tiers', () => {
    expect(refused(() => save(h, 'settings', null, { kinds: { change: { floor: 'platinum' } } }))).toBe('V1');
    expect(refused(() => save(h, 'settings', null, { tiers: ['only'] }))).toBe('V1');
  });
  it('V2: a table cell below its floor', () => {
    expect(refused(() => save(h, 'settings', null, { table: { plan: { S: 'light' } } }))).toBe('V2');
  });
  it('V4: an unknown rule key', () => {
    expect(refused(() => save(h, 'settings', null, { rules: [{ id: 'mine', when: { colour: 'red' } as never, minTier: 'strong' }] }))).toBe('V4');
  });
  it('V5: a project cannot lower a floor or switch a shipped rule off', () => {
    expect(refused(() => save(h, 'projects', 'p1', { kinds: { plan: { floor: 'light' } } }))).toBe('V5');
    expect(h.policy.effective('p1').kinds.plan.floor).toBe('strong');
    expect(refused(() => save(h, 'projects', 'p1', { rules: [{ id: 'done-gate', on: false }] }))).toBe('V5');
    expect(refused(() => save(h, 'personas', 'x', { rules: [{ id: 'done-gate', minTier: 'light' }] }))).toBe('V5');
  });
  it('V6: warns when a floor has no executor ready', () => {
    const r = save(harness(), 'settings', null, { kinds: { change: { floor: 'strong' } }, table: { change: { S: 'strong', M: 'strong', L: 'strong', XL: 'strong' } } }, false, ['light']);
    expect(r.warnings.some((w) => w.rule === 'V6')).toBe(true);
  });
  it('V7: warns about an unknown profile id and ignores it', () => {
    expect(save(harness(), 'settings', null, { prefer: { review: ['ghost'] } }).warnings.some((w) => w.rule === 'V7')).toBe(true);
  });
  it('V8: a negative price or token count', () => {
    expect(refused(() => save(h, 'settings', null, { reviewMinutes: { S: -1 } }))).toBe('V8');
    expect(refused(() => save(h, 'settings', null, { typicalTokens: { change: { S: { in: 0, out: 5 } } } }))).toBe('V8');
  });
  it('V9: an effort profile that does not exist', () => {
    expect(refused(() => save(h, 'settings', null, { kinds: { change: { effort: 'turbo' } } }))).toBe('V9');
  });
});

describe('policy levels', () => {
  it('a project patch that raises a floor wins, and a table cell set at project level beats Settings', () => {
    const h = harness();
    save(h, 'projects', 'p1', { kinds: { change: { floor: 'strong' } }, table: { change: { S: 'strong', M: 'strong', L: 'strong', XL: 'strong' }, question: { S: 'standard' } } });
    const p = h.policy.effective('p1');
    expect(p.kinds.change.floor).toBe('strong');
    expect(p.table.question.S).toBe('standard');
    expect(h.policy.effective('other').kinds.change.floor).toBe('standard');
  });

  it('Settings may loosen a shipped rule only with a confirm', () => {
    const h = harness();
    expect(refused(() => save(h, 'settings', null, { rules: [{ id: 'done-gate', on: false }] }))).toBe('loosen');
    const done = save(h, 'settings', null, { rules: [{ id: 'done-gate', on: false }] }, true);
    expect(done.loosened.length).toBeGreaterThan(0);
    expect(h.policy.effective().rules.find((r) => r.id === 'done-gate')?.on).toBe(false);
  });

  it('changes a model tier for any provider with no code change', async () => {
    const h = harness();
    save(h, 'settings', null, { table: { question: { S: 'standard' } } });
    const d = await h.router.decide({ source: 'chat', projectId: 'p1', attended: true, text: 'x', trusted: true, kind: 'question', legacy: { profileId: 'claude', model: null } });
    expect(d.target).toBe('standard');
  });

  it('a project set to off switches routing off for itself', async () => {
    const h = harness();
    save(h, 'projects', 'p1', { mode: 'off' });
    expect(h.policy.mode('chat', 'p1')).toBe('off');
    expect(h.policy.mode('chat', 'p2')).toBe('on');
  });

  it('a broken user file is skipped and the shipped policy applies', () => {
    const h = harness();
    fs.writeFileSync(h.config.routingPolicyUserFile, '{ not json');
    expect(h.policy.problem()).toMatch(/was not used/);
    expect(h.policy.effective().kinds.plan.floor).toBe('strong');
    fs.writeFileSync(h.config.routingPolicyUserFile, JSON.stringify({ version: 1, settings: { table: { plan: { S: 'light' } } } }));
    fs.utimesSync(h.config.routingPolicyUserFile, new Date(), new Date(Date.now() + 5000));
    expect(h.policy.problem()).toMatch(/below its floor/);
    expect(h.policy.effective().table.plan.S).toBe('strong');
  });

});
