import { describe, expect, it } from 'vitest';
import { describeRule, type MyRule, type PolicyPatch, type RoutingLevel } from '../../contracts/api.ts';
import { FULL, harness, request, type Harness } from '../support/routing.ts';


const ctx = (h: Harness) => ({ profileIds: new Set(FULL.map((c) => c.profile.id)), effortProfiles: new Set(h.config.effortProfiles.map((p) => p.id)), availableTiers: new Set(h.policy.base().tiers), myRulesMax: h.config.routingMyRulesMax, ruleTextChars: h.config.routingRuleTextChars, instructionsMaxChars: h.config.routingInstructionsMaxChars });
const save = (h: Harness, myRules: MyRule[], level: RoutingLevel = 'settings', id: string | null = null) => h.policy.save(level, id, { myRules } as PolicyPatch, ctx(h), false);
const refused = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { rule: string }).rule; } return null; };
const mine = (id: string, when: MyRule['when'], then: MyRule['then']): MyRule => ({ id, text: id, when, then });

describe('my rules move the pick and are named in Why', () => {
  it('a tier rule may choose a lighter tier than the table, and the reason names it', async () => {
    const h = harness();
    save(h, [mine('questions light', { kinds: ['question'] }, { tier: 'light' })]);
    const d = await h.router.decide(request('how does the parser work, and what does each part of it do in detail', { kind: 'question', estimate: { usd: 1, minutes: null, reviewRounds: null } }));
    expect(d.target).toBe('light');
    expect(d.chosen?.tier).toBe('light');
    expect(d.reason).toContain('Your rule "questions light" puts it at light.');
  });

  it('is clamped to the floor: it never goes below a kind floor or a shipped hard rule', async () => {
    const h = harness();
    save(h, [mine('changes light', { kinds: ['change'] }, { tier: 'light' })]);
    const plain = await h.router.decide(request('fix it', { kind: 'change' }));
    expect(plain.chosen?.tier).toBe('standard');
    expect(plain.reason).toContain('asks for light, but this work needs standard at least');
    const critical = await h.router.decide(request('update it', { kind: 'change', writes: ['src/auth/session.ts'] }));
    expect(critical.floor).toBe('strong');
    expect(critical.chosen?.tier).toBe('strong');
  });

  it('an agent rule uses the named agent when it passes every check, and says why when it cannot', async () => {
    const h = harness();
    save(h, [mine('reviews on opus', { kinds: ['review'] }, { agent: 'claude:opus' }), mine('changes on haiku', { kinds: ['change'] }, { agent: 'claude:haiku' })]);
    expect((await h.router.decide(request('look over it', { kind: 'review' }))).chosen?.profileId).toBe('claude:opus');
    const below = await h.router.decide(request('fix it', { kind: 'change' }));
    expect(below.chosen?.profileId).toBe('claude:sonnet');
    expect(below.factors.find((f) => f.code === 'my-rule-agent')?.text).toContain('needs standard or above');
  });

  it('matches words only from trusted text, and conditions combine', async () => {
    const h = harness();
    save(h, [mine('parser strong', { kinds: ['change'], words: ['parser'] }, { tier: 'strong' })]);
    expect((await h.router.decide(request('rework the parser', { kind: 'change' }))).target).toBe('strong');
    expect((await h.router.decide(request('rework the parser', { kind: 'change', trusted: false }))).target).toBe('standard');
    expect((await h.router.decide(request('rework the parser', { kind: 'write' }))).target).toBe('standard');
  });

  it('a persona rule starts the work as that persona, only where the persona is placed', async () => {
    const placed = harness(FULL, {}, { personaPlaced: (id, project) => id === 'reviewer' && project === 'p1' });
    save(placed, [mine('reviews as reviewer', { kinds: ['review'] }, { persona: 'reviewer' })]);
    expect((await placed.router.decide(request('x', { kind: 'review' }))).persona).toEqual({ id: 'reviewer', rule: 'reviews as reviewer' });
    const elsewhere = await placed.router.decide(request('x', { kind: 'review', projectId: 'p2' }));
    expect(elsewhere.persona).toBeUndefined();
    expect(elsewhere.factors.find((f) => f.code === 'my-rule-persona')?.text).toContain('not placed');
  });

  it("a project's own rules come before the ones from Settings", async () => {
    const h = harness();
    save(h, [mine('settings light', { kinds: ['question'] }, { tier: 'light' })]);
    save(h, [mine('project strong', { kinds: ['question'] }, { tier: 'strong' })], 'projects', 'p1');
    expect((await h.router.decide(request('what?', { kind: 'question' }))).target).toBe('strong');
    expect((await h.router.decide(request('what?', { kind: 'question', projectId: 'p2' }))).target).toBe('light');
  });
});

describe('my rules are validated before they are saved', () => {
  const h = harness();
  it('refuses an unknown condition, no condition, an unknown tier, two actions, or too many rules', () => {
    expect(refused(() => save(h, [mine('a', { colour: ['red'] } as never, { tier: 'light' })]))).toBe('V10');
    expect(refused(() => save(h, [mine('a', {}, { tier: 'light' })]))).toBe('V10');
    expect(refused(() => save(h, [mine('a', { kinds: ['change'] }, { tier: 'platinum' })]))).toBe('V10');
    expect(refused(() => save(h, [mine('a', { kinds: ['change'] }, { tier: 'strong', agent: 'claude:opus' })]))).toBe('V10');
    expect(refused(() => save(h, [mine('a', { kinds: ['nonsense' as never] }, { tier: 'strong' })]))).toBe('V10');
    const many = Array.from({ length: h.config.routingMyRulesMax + 1 }, (_, i) => mine(`r${i}`, { kinds: ['change'] }, { tier: 'strong' }));
    expect(refused(() => save(h, many))).toBe('V10');
  });

  it('a project may keep its own rules, since they never lower a floor', () => {
    expect(refused(() => save(h, [mine('p', { kinds: ['question'] }, { tier: 'light' })], 'projects', 'p1'))).toBeNull();
  });

  it('saving a rule does not ask again for a loosening confirmed before, but a new one still asks', () => {
    const h2 = harness();
    const rules = [{ id: 'done-gate', on: false }];
    h2.policy.save('settings', null, { rules }, ctx(h2), true);
    expect(refused(() => h2.policy.save('settings', null, { rules, myRules: [mine('x', { kinds: ['change'] }, { tier: 'strong' })] }, ctx(h2), false))).toBeNull();
    expect(refused(() => h2.policy.save('settings', null, { rules: [...rules, { id: 'code-review', on: false }] }, ctx(h2), false))).toBe('loosen');
  });

  it('warns about an agent that is not a profile', () => {
    expect(save(h, [mine('x', { kinds: ['change'] }, { agent: 'nobody' })]).warnings.map((w) => w.rule)).toContain('V7');
  });
});

describe('routing settings', () => {
  it('sit under Agents and models, not Advanced', async () => {
    const { homeOf } = await import('../../web/src/features/settings/sections.ts');
    expect(homeOf({ key: 'ACC_ROUTING_PAYER_ORDER' } as never).id).toBe('agents');
  });
});

describe('the rule text', () => {
  it('says the rule in words', () => {
    const names = { agent: (id: string) => `Agent ${id}`, persona: (id: string) => `P-${id}` };
    expect(describeRule({ when: { kinds: ['review'], domain: ['code'] }, then: { agent: 'opus' } }, names)).toBe('Review work in code: use Agent opus');
    expect(describeRule({ when: { words: ['migration'], sizes: ['L'] }, then: { tier: 'strong' } }, names)).toBe('Any work of size L that says "migration": use strong tier');
  });
});

