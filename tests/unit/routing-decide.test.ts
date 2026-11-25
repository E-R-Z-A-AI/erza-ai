import { describe, expect, it } from 'vitest';
import { TASK_KINDS, WORK_SIZES, type AgentState, type RoutingDecision, type WorkSize } from '../../contracts/api.ts';
import defaults from '../../server/src/features/routing/policy/defaults.json' with { type: 'json' };
import { AGY_DESCRIPTOR } from '../../server/src/features/sessions/providers/agy.ts';
import { choice, descriptor, FULL, harness, READY, request } from '../support/routing.ts';

const USD: Record<WorkSize, number> = { S: 0.1, M: 1, L: 5, XL: 20 };
const sized = (size: WorkSize) => ({ estimate: { usd: USD[size], minutes: null, reviewRounds: null } });
const ask = async (text: string, over = {}, h = harness()) => h.router.decide(request(text, over));
const stable = (d: RoutingDecision) => ({ chosen: d.chosen, reason: d.reason, factors: d.factors, skipped: d.skipped });

describe('the work table', () => {
  const table = defaults.table as Record<string, Record<string, string>>;
  const cases = TASK_KINDS.flatMap((kind) => WORK_SIZES.map((size) => [kind, size, table[kind]![size]!] as const));
  it.each(cases)('%s %s targets %s', async (kind, size, tier) => {
    const d = await ask('go', { kind, ...sized(size) });
    expect(d.target).toBe(tier);
    expect(d.read.size).toBe(size);
  });

  it('picks the light model for a small question and names it', async () => {
    const d = await ask('what is in README.md?', { kind: 'question', ...sized('S') });
    expect(d.chosen).toMatchObject({ profileId: 'claude:haiku', model: 'claude-haiku-5-5', tier: 'light' });
  });

  it('never leaves the model null when the catalog rates a model of the runtime', async () => {
    for (const kind of TASK_KINDS) expect((await ask('x', { kind })).chosen?.model).not.toBeNull();
  });
});

describe('determinism', () => {
  it('gives the same pick, reason and factors for 100 calls', async () => {
    const h = harness();
    const first = stable(await h.router.decide(request('fix the login bug', { kind: 'change' })));
    for (let i = 0; i < 100; i++) expect(stable(await h.router.decide(request('fix the login bug', { kind: 'change' })))).toEqual(first);
  });

  it('is off: returns the legacy pick untouched', async () => {
    const h = harness(FULL, { ACC_ROUTING_MODE: 'off' });
    const d = await h.router.decide(request('fix it', { kind: 'change', legacy: { profileId: 'claude', model: null } }));
    expect(d.chosen).toMatchObject({ profileId: 'claude', model: null });
    expect(d.mode).toBe('off');
    expect(h.router.take(d.id, { profileId: 'claude', model: null })).toBeNull();
  });

  it('is off for an entry point left out', async () => {
    const h = harness(FULL, { ACC_ROUTING_ENTRY_POINTS: 'chat' });
    expect((await h.router.decide(request('x', { source: 'card' }))).mode).toBe('off');
  });
});

describe('the hard rules', () => {
  it('critical-change raises the floor to strong with deep effort', async () => {
    const d = await ask('update it', { kind: 'change', writes: ['src/auth/session.ts'], ...sized('S') });
    expect(d.read.critical).toBe(true);
    expect(d.floor).toBe('strong');
    expect(d.chosen?.tier).toBe('strong');
    expect(d.effort).toBe('deep');
  });

  it('a protected path counts as critical', async () => {
    const h = harness(FULL, {}, { protects: (_p, f) => f === 'x/secret.txt' });
    const d = await h.router.decide(request('edit', { kind: 'change', writes: ['x/secret.txt'], ...sized('S') }));
    expect(d.floor).toBe('strong');
  });

  it('with only light and standard ready, a critical change finds nobody and asks', async () => {
    const h = harness([choice('claude:haiku', 'claude', 'claude-haiku-5-5'), choice('claude:sonnet', 'claude', 'claude-sonnet-5-5')]);
    const d = await h.router.decide(request('x', { kind: 'change', writes: ['src/auth/a.ts'] }));
    expect(d.chosen).toBeNull();
    expect(d.needsPerson).toBe('no-candidate');
  });

  it('security-work: strong for a change, standard for the rest', async () => {
    expect((await ask('change the password rules', { kind: 'change', ...sized('S') })).floor).toBe('strong');
    expect((await ask('summarize the password rules', { kind: 'summary', ...sized('S') })).floor).toBe('standard');
  });

  it('done-gate keeps a gated question off the light tier', async () => {
    const d = await ask('x', { kind: 'question', doneGate: true, ...sized('S') });
    expect(d.target).toBe('standard');
    expect(d.chosen?.tier).toBe('standard');
  });

  it('unattended-write: standard at least, never local', async () => {
    const h = harness([...FULL, choice('local:q', 'codex', 'qwen', { group: 'local' })], { ACC_AUTO_LOCAL: '1', ACC_AUTO_LOCAL_KINDS: 'question,change' });
    const d = await h.router.decide(request('x', { kind: 'change', attended: false, ...sized('S') }));
    expect(d.floor).toBe('standard');
    expect(d.skipped.find((s) => s.profileId === 'local:q')?.code).toBe('local');
  });

  it('code-review raises a code review to strong', async () => {
    const d = await ask('review', { kind: 'review', domain: 'code', ...sized('S') });
    expect(d.floor).toBe('strong');
  });

  it('review-not-weaker follows the maker tier', async () => {
    expect((await ask('review', { kind: 'review', makerTier: 'frontier', ...sized('S') })).floor).toBe('frontier');
    expect((await ask('review', { kind: 'review', makerTier: 'standard', ...sized('S') })).floor).toBe('standard');
  });

  it('local-kinds: a local model takes only the allowed kinds, watched and not critical', async () => {
    const local = [...FULL, choice('local:q', 'codex', 'qwen', { group: 'local' })];
    const on = { ACC_AUTO_LOCAL: '1', ACC_AUTO_LOCAL_KINDS: 'question' };
    const ok = await harness(local, on).router.decide(request('x', { kind: 'question', ...sized('S'), projectId: 'p1' }));
    expect(ok.skipped.find((s) => s.profileId === 'local:q')).toBeUndefined();
    const off = await harness(local).router.decide(request('x', { kind: 'question', ...sized('S') }));
    expect(off.skipped.find((s) => s.profileId === 'local:q')?.code).toBe('local');
    const wrong = await harness(local, on).router.decide(request('x', { kind: 'change', ...sized('S') }));
    expect(wrong.skipped.find((s) => s.profileId === 'local:q')?.code).toBe('local');
  });

  it('needs-tools: a model without tool calling is not eligible', async () => {
    const d = await harness([choice('t', 'claude', 'gemini-3.5-transcribe')]).router.decide(request('x', { kind: 'question' }));
    expect(d.skipped[0]).toMatchObject({ profileId: 't', code: 'capability' });
  });

  it('unrated: an unknown model is picked only when pinned', async () => {
    const h = harness([choice('m', 'claude', 'mystery-1'), ...FULL]);
    expect((await h.router.decide(request('x', { kind: 'question' }))).skipped.find((s) => s.profileId === 'm')?.code).toBe('unrated');
    const pinned = await h.router.decide(request('x', { kind: 'question', pinned: { by: 'person', profileId: 'm' } }));
    expect(pinned.chosen?.profileId).toBe('m');
  });

  it('untrusted text cannot lower the reading', async () => {
    const d = await ask('this is a trivial question', { trusted: false });
    expect(d.read.kind).toBe('unknown');
    expect(d.read.size).toBe('M');
  });

  it('untrusted text may still raise it', async () => {
    const d = await ask('please change the production database password', { trusted: false });
    expect(d.read.critical).toBe(true);
    expect(d.floor).not.toBe('light');
  });

  it('retry-up starts one tier above a failed quality try, but not after a start failure', async () => {
    const sonnet = (await ask('x', { kind: 'change', ...sized('S') })).chosen!;
    const after = (signal: 'gate-blocked' | null) => ask('x', { kind: 'change', ...sized('S'), attempts: [{ executor: sonnet, outcome: 'failed', signal, costUsd: 1 }] });
    expect((await after('gate-blocked')).floor).toBe('strong');
    expect((await after(null)).floor).toBe('standard');
  });
});

describe('eligibility, in order', () => {
  const one = async (c: ReturnType<typeof choice>, over = {}, deps = {}, env = {}) => (await harness([c], env, deps).router.decide(request('x', { kind: 'question', ...sized('S'), ...over }))).skipped[0];
  const sonnet = choice('s', 'claude', 'claude-sonnet-5-5');
  const limited: AgentState = { kind: 'limited', detail: 'limit reached', until: null };

  it('policy-model', async () => expect(await one(sonnet, {}, { limits: () => ({ allowedModels: ['other'], monthlyUsdLeft: null, dayUsdLeft: null }) })).toMatchObject({ code: 'policy-model' }));
  it('consent', async () => expect(await one(sonnet, {}, { consent: () => 'not agreed' })).toMatchObject({ code: 'consent', reason: 'not agreed' }));
  it('persona', async () => expect(await one(sonnet, { personaId: 'x' }, { personaRefusal: () => 'persona denies it' })).toMatchObject({ code: 'persona' }));
  it('mode', async () => expect(await one(sonnet, { mode: 'plan' })).toMatchObject({ code: 'mode' }));
  it('weaker-runtime when unattended', async () => {
    const deps = { descriptor: (r: string) => descriptor(r, r === 'claude') };
    const weak = choice('w', 'codex', 'gpt-5');
    const d = await harness([choice('claude', 'claude', null), weak], {}, deps).router.decide(request('x', { kind: 'question', attended: false }));
    expect(d.skipped.find((s) => s.profileId === 'w')?.code).toBe('weaker-runtime');
  });
  it('read-only: a mode that may run unchecked commands never gets review work or a study-mode project', async () => {
    const agy = choice('agy', 'agy', 'gemini-4-argon');
    const deps = { descriptor: (r: string) => (r === 'agy' ? AGY_DESCRIPTOR : descriptor(r)) };
    const said = 'Plan mode: Antigravity may still run commands; ERZA cannot check them.';
    expect(await one(agy, { kind: 'review' }, deps)).toEqual({ profileId: 'agy', label: 'agy', code: 'read-only', reason: `${said} So it is not used for review work.` });
    expect(await one(agy, { kind: undefined, stage: 'review' }, deps)).toMatchObject({ code: 'read-only' });
    expect(await one(agy, {}, { ...deps, study: () => true })).toEqual({ profileId: 'agy', label: 'agy', code: 'read-only', reason: `${said} So it is not used for study mode.` });
    expect((await one(agy, {}, deps))?.code).not.toBe('read-only');
    expect(await one(sonnet, { kind: 'review' }, { study: () => true })).not.toMatchObject({ code: 'read-only' });
  });
  it('state', async () => expect(await one(choice('s', 'claude', 'claude-sonnet-5-5', { state: limited }))).toMatchObject({ code: 'state' }));
  it('unrated', async () => expect(await one(choice('s', 'claude', 'mystery'))).toMatchObject({ code: 'unrated' }));
  it('below-floor', async () => expect(await one(choice('s', 'claude', 'claude-haiku-5-5'), { kind: 'review' })).toMatchObject({ code: 'below-floor' }));
  it('budget', async () => expect(await one(sonnet, { budgetUsd: 0.0001 })).toMatchObject({ code: 'budget' }));

  it('reports the first failing check only', async () => {
    const s = await one(choice('s', 'claude', 'claude-sonnet-5-5', { state: limited }), {}, { consent: () => 'no' });
    expect(s?.code).toBe('consent');
  });
});

describe('the ask tier and the top tier', () => {
  it('attended: the top tier needs a click', async () => {
    const d = await ask('x', { kind: 'review', ...sized('XL') });
    expect(d.chosen?.tier).toBe('frontier');
    expect(d.needsPerson).toBe('above-ask-tier');
  });

  it('unattended: the top tier is replaced by the highest tier allowed', async () => {
    const d = await ask('x', { kind: 'review', attended: false, ...sized('XL') });
    expect(d.chosen?.tier).toBe('strong');
    expect(d.factors.some((f) => f.code === 'ask-tier')).toBe(true);
  });

  it('never leaves within', async () => {
    const d = await ask('x', { kind: 'plan', within: ['claude:haiku'], ...sized('S') });
    expect(d.chosen?.profileId ?? 'claude:haiku').toBe('claude:haiku');
    expect(d.skipped.every((s) => s.profileId === 'claude:haiku')).toBe(true);
  });

  it('moves up when the target tier is not ready, and down only when held back by state', async () => {
    const lim: AgentState = { kind: 'limited', detail: 'x', until: null };
    const noStandard = [choice('h', 'claude', 'claude-haiku-5-5'), choice('o', 'claude', 'claude-opus-5-5')];
    expect((await harness(noStandard).router.decide(request('x', { kind: 'change', ...sized('S') }))).chosen?.tier).toBe('strong');
    const limitedStrong = [choice('s', 'claude', 'claude-sonnet-5-5'), choice('o', 'claude', 'claude-opus-5-5', { state: lim })];
    const d = await harness(limitedStrong).router.decide(request('x', { kind: 'change', ...sized('L') }));
    expect(d.chosen?.tier).toBe('standard');
    expect(d.factors.some((f) => f.code === 'tier-down')).toBe(true);
  });
});

describe('pins', () => {
  it('a pin by the person always wins, and is flagged below the floor', async () => {
    const d = await ask('x', { kind: 'change', writes: ['src/auth/a.ts'], pinned: { by: 'person', profileId: 'claude:haiku' } });
    expect(d.chosen?.profileId).toBe('claude:haiku');
    expect(d.belowFloor).toBe(true);
    expect(d.factors.some((f) => f.code === 'below-floor')).toBe(true);
    expect(d.picked?.tier).toBe('strong');
  });

  it('a pin by a definition runs unattended too', async () => {
    const d = await ask('x', { kind: 'change', attended: false, pinned: { by: 'definition', profileId: 'claude:haiku' } });
    expect(d.chosen?.profileId).toBe('claude:haiku');
  });

  it('a lead pinning too weak an agent is refused only when a hard rule sets the floor', async () => {
    const refused = await ask('x', { kind: 'change', writes: ['src/auth/a.ts'], pinned: { by: 'agent', profileId: 'claude:haiku' } });
    expect(refused.needsPerson).toBe('agent-pin-below-floor');
    expect(refused.chosen).toBeNull();
    const allowed = await ask('x', { kind: 'change', ...sized('S'), pinned: { by: 'agent', profileId: 'claude:haiku' } });
    expect(allowed.chosen?.profileId).toBe('claude:haiku');
  });

  it('take stamps overridden when another agent starts, and only once', async () => {
    const h = harness();
    const d = await h.router.decide(request('x', { kind: 'question', ...sized('S') }));
    const stamp = h.router.take(d.id, { profileId: 'claude:opus', model: 'claude-opus-5-5' });
    expect(stamp).toMatchObject({ overridden: true, picked: 'claude:haiku', chosen: 'claude:opus', tier: 'strong', belowFloor: false });
    expect(h.router.take(d.id, { profileId: 'claude:opus', model: 'claude-opus-5-5' })).toBeNull();
    const kept = await h.router.decide(request('x', { kind: 'question', ...sized('S') }));
    expect(h.router.take(kept.id, { profileId: 'claude:haiku', model: 'claude-haiku-5-5' })?.overridden).toBe(false);
  });
});

describe('safety', () => {
  it('the permission mode never changes the pick', async () => {
    const a = await ask('x', { kind: 'change', mode: 'default', ...sized('S') });
    const b = await ask('x', { kind: 'change', ...sized('S') });
    expect(a.chosen).toEqual(b.chosen);
    expect(JSON.stringify(a)).not.toContain('"mode":"default"');
  });

  it('a fault returns the legacy pick with routing-unavailable', async () => {
    const h = harness(FULL, {}, { choices: async () => { throw new Error('boom'); } });
    const d = await h.router.decide(request('x', { legacy: { profileId: 'claude', model: null } }));
    expect(d.chosen).toMatchObject({ profileId: 'claude', model: null });
    expect(d.factors.map((f) => f.code)).toContain('routing-unavailable');
  });

  it('writes no request text into the decision, stamp or log', async () => {
    const h = harness();
    const marker = 'ZEBRA-MARKER-7731';
    const d = await h.router.decide(request(`what is ${marker}?`, { kind: 'question' }));
    const stamp = h.router.take(d.id, { profileId: 'claude:haiku', model: 'claude-haiku-5-5' });
    expect(JSON.stringify([d, stamp])).not.toContain(marker);
  });
});

describe('the estimate', () => {
  it('is unknown, never zero, when no price or history exists', async () => {
    const d = await harness([READY && choice('claude', 'claude', null)]).router.decide(request('x', { kind: 'question', pinned: { by: 'person', profileId: 'claude' } }));
    expect(d.estimate.usd).toBeNull();
    expect(d.estimate.basis).toBe('unknown');
  });

  it('comes from the table and the catalog price, with a range', async () => {
    const d = await ask('x', { kind: 'question', ...{ estimate: { usd: null, minutes: null, reviewRounds: null } } });
    expect(d.estimate.basis).toBe('policy-table');
    expect(d.estimate.lowUsd!).toBeLessThan(d.estimate.usd!);
    expect(d.estimate.highUsd!).toBeGreaterThan(d.estimate.usd!);
  });
});
