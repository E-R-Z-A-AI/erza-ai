import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent, SessionRecord, TrialSessionMark } from '../../contracts/api.ts';
import type { ImprovementTarget } from '../../contracts/improvement.ts';
import { PERSONAL_SCOPE, resolvePolicy, type PolicyPatch } from '../../server/src/features/access/index.ts';
import { BackgroundService, BackgroundStore } from '../../server/src/features/background/index.ts';
import { EventBus } from '../../server/src/features/events/index.ts';
import { ImprovementService, ImprovementStore } from '../../server/src/features/improvement/index.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { PersonaStore } from '../../server/src/features/personas/index.ts';
import { reviseSkill, skillChangeRefusal, skillText, SkillLibrary } from '../../server/src/features/skills/index.ts';
import { celLanguage, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { backgroundConfig } from '../../server/src/shared/config/background.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { Store } from '../../server/src/shared/store.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const LANG = celLanguage(2_000);
const letters = (hex: string) => hex.replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]);
const unique = () => letters(randomUUID().replace(/-/g, '').slice(0, 10));

async function world(opts: { policy?: PolicyPatch; env?: Record<string, string> } = {}) {
  const dataDir = tempDir('improve-data');
  const skillsRoot = tempDir('improve-skills');
  const config = loadConfig({ ...isolatedEnv(dataDir), ACC_SKILL_ROOTS: skillsRoot, ...opts.env });
  const tag = unique();
  const skillName = `tidy-${tag}`;
  const skillFile = path.join(skillsRoot, skillName, 'SKILL.md');
  const skillBody = (body: string) => `---\nname: ${skillName}\ndescription: Keeps notes tidy.\n---\n${body}\n`;
  fs.mkdirSync(path.dirname(skillFile), { recursive: true });
  fs.writeFileSync(skillFile, skillBody('Write notes in long paragraphs.'));
  const library = new SkillLibrary(config, () => []);
  const skill = library.all().find((s) => s.name === skillName)!;
  const personas = new PersonaStore(new Store(dataDir), config);
  const persona = personas.create(fieldsFromV1({ name: `Writer ${tag}`, instructions: 'Be wordy.', instructionsFile: null, profileId: 'cheap', denies: [], budgetUsdPerMonth: null, next: null }));

  const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const bus = new EventBus();
  const seen: string[] = [];
  bus.on((e) => seen.push(e.name));
  const policies = { effective: async () => resolvePolicy([{ level: 'organisation', policy: opts.policy ?? {} }]) };
  const workflows = new WorkflowStore({ databases, lang: LANG, nameChars: 120, published: () => {} });
  const runs = new RunStore({ databases, notify: (e) => bus.emit(e) });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 200, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
  const prompts: string[] = [];
  const reply = { text: '' };
  const profile = (id: string) => (id === 'cheap' ? { id, model: 'cheap-model' } : null);
  const gate = policyGate({ policies, runs, modelOf: (id) => profile(id)?.model ?? null });
  const service = new RunService({
    runs, engine, eventPage: 500, mayRunAs: (actor, runAs) => runAs === actor.id,
    versions: { workflow: async (id) => (await workflows.get(id)).workflow, version: (w, v) => workflows.version(w, v) },
    bindings: { lang: LANG, gate, runtime: async () => { throw new Error('no session'); }, model: async (req) => { prompts.push(req.prompt); return { text: reply.text, costUsd: null }; }, card: async () => {} },
  });
  const projectId = `proj-${randomUUID()}`;
  const background = new BackgroundService({
    config: backgroundConfig({}), store: new BackgroundStore(databases), workflows, runs: service, gate, policies,
    graph: { digest: async () => null, putModelSummary: async () => {}, idle: async () => {} },
    projectName: (id) => (id === projectId ? 'Shop' : undefined), profile, on: (l) => bus.on(l), emit: (e) => bus.emit(e), warn: () => {},
  });
  await background.saveSetting({ choice: { kind: 'ask' }, monthlyCapUsd: null, paused: false });
  await (await databases.store('structured')).run('DELETE FROM run WHERE reserve_usd IS NOT NULL');
  // One shared Postgres serves every case, and the open-proposal limit counts the whole owner's rows, so each world starts them clean.
  const improvementStore = new ImprovementStore(databases);
  await improvementStore.openCount(PERSONAL_SCOPE);
  await (await databases.store('structured')).run('DELETE FROM improvement_proposal');

  const records = new Map<string, SessionRecord>();
  const marks = new Map<string, TrialSessionMark>();
  const audit: { actor: string; detail: string; action: string }[] = [];
  const improvement = new ImprovementService({
    config, store: improvementStore, background, session: (id) => records.get(id), mark: (id) => marks.get(id) ?? null,
    targets: {
      read: (t) => (t.kind === 'skill' ? skillText(library, t.skillId) : t.kind === 'persona-instructions' ? (personas.get(t.personaId) ? { name: personas.get(t.personaId)!.name, text: personas.get(t.personaId)!.instructions } : null) : null),
      apply: (t, after) => { if (t.kind === 'skill') reviseSkill(library, t.skillId, after); else if (t.kind === 'persona-instructions') personas.applyChange(t.personaId, { field: 'personality', set: { freeText: after } }); },
      refusal: (t, before, after) => (t.kind === 'skill' ? skillChangeRefusal(before, after) : null),
    },
    on: (l) => bus.on(l), emit: (e) => bus.emit(e),
    audit: (n) => audit.push({ actor: n.actor, detail: n.detail ?? '', action: n.action }), warn: () => {},
  });
  await background.answer(projectId, 'allow', { kind: 'ask' });
  await improvement.idle();

  let seq = 0;
  const event = (e: Record<string, unknown>) => ({ seq: ++seq, at: '2026-11-17T10:00:00Z', turn: 1, ...e }) as SessionEvent;
  const session = (over: { corrections?: string[]; persona?: boolean; opensSkill?: boolean } = {}) => {
    const id = `s-${randomUUID()}`;
    const corrections = over.corrections ?? ['no, short bullet points', "don't write paragraphs"];
    const record: SessionRecord = {
      id, provider: 'claude', projectId, projectName: 'Shop', root: '/r', title: 't', status: 'completed', createdAt: '2026-11-17T10:00:00Z', updatedAt: '2026-11-17T10:05:00Z',
      providerSessionId: 'x', model: null, mode: 'default', turn: 3, droppedEvents: 0,
      ...(over.persona ? { persona: { id: persona.id, name: persona.name, denies: [] } } : {}),
      capabilities: { context: false, skills: over.opensSkill === false ? [] : [{ id: skill.id, name: skill.name, path: skill.path }], mcp: [], mcpSkipped: null },
      events: [
        event({ kind: 'prompt', text: 'write my notes' }),
        ...(over.opensSkill === false ? [] : [event({ kind: 'tool', phase: 'call', toolId: 't1', name: 'Read', summary: skill.path, paths: [skill.path] })]),
        ...corrections.map((text) => event({ kind: 'prompt', text })),
      ],
    };
    records.set(id, record);
    return id;
  };
  const allow = (profileId = 'cheap', monthlyCapUsd: number | null = null) => background.saveSetting({ choice: { kind: 'profile', profileId }, monthlyCapUsd, paused: false });
  const say = (after: string, reason = 'You corrected the length twice.') => { reply.text = JSON.stringify({ after, reason }); };
  return { config, bus, seen, skill, skillFile, skillBody, persona, personas, library, background, improvement, prompts, projectId, records, marks, audit, session, allow, say, raw: (text: string) => { reply.text = text; }, databases, runs, service };
}

describe('self-improvement levels 1 and 2 (spec 10)', () => {
  const open: DatabaseProviders[] = [];
  const build = async (opts?: Parameters<typeof world>[0]) => { const w = await world(opts); open.push(w.databases); return w; };
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });
  const target = (w: Awaited<ReturnType<typeof world>>): ImprovementTarget => ({ kind: 'skill', skillId: w.skill.id });

  it('leaves the target untouched until the person approves, and puts the proposal in the Inbox as kind proposal (AC-1)', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    const before = fs.readFileSync(w.skillFile, 'utf8');
    const outcome = await w.improvement.consider(w.session());
    expect(outcome.status).toBe('proposed');
    expect(w.prompts).toHaveLength(1);
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(before);

    const [proposal] = await w.improvement.list();
    expect(proposal).toMatchObject({ state: 'open', target: target(w), reason: expect.stringContaining('corrected'), evidence: expect.arrayContaining([expect.objectContaining({ note: expect.stringContaining('short bullet points') })]) });
    expect(proposal.before).toBe(before);
    const items = (await w.improvement.inboxItems()).filter((i) => i.id === `improvement:${proposal.id}`);
    expect(items).toHaveLength(1);
    // No action: the Inbox's Approve all settles only lines that carry one, so each change is opened and approved alone.
    expect(items[0]).toMatchObject({ kind: 'proposal', action: null, open: { label: 'Review', view: 'inbox' }, dismiss: { label: 'Reject' } });
    expect(w.seen).toContain('inbox-changed');
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(before);
  }, 60_000);

  it('applies the after text through the skills API and the personas API, and the audit names the actor and the proposal (AC-2)', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    await w.improvement.consider(w.session());
    const [skillProposal] = await w.improvement.list();
    await w.improvement.approve(skillProposal.id);
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(w.skillBody('Write short bullet points.'));
    expect(w.audit.find((a) => a.action === 'behaviour change applied')).toMatchObject({ actor: 'person', detail: expect.stringContaining(skillProposal.id) });
    expect((await w.improvement.list()).find((p) => p.id === skillProposal.id)?.state).toBe('applied');
    await expect(w.improvement.approve(skillProposal.id)).rejects.toMatchObject({ status: 409 });

    w.say('Be brief.');
    await w.improvement.consider(w.session({ persona: true, opensSkill: false }));
    const personaProposal = (await w.improvement.list()).find((p) => p.target.kind === 'persona-instructions')!;
    expect(w.personas.get(w.persona.id)!.instructions).toBe('Be wordy.');
    await w.improvement.approve(personaProposal.id);
    expect(w.personas.get(w.persona.id)).toMatchObject({ instructions: 'Be brief.', name: w.persona.name, profileId: 'cheap' });
    expect(w.audit.filter((a) => a.actor === 'person').map((a) => a.detail).join('\n')).toContain(personaProposal.id);
  }, 60_000);

  it('does not propose a rejected change again for the same target and text (AC-3)', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    await w.improvement.consider(w.session());
    const [first] = await w.improvement.list();
    await w.improvement.reject(first.id);
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(first.before);

    expect(await w.improvement.consider(w.session())).toMatchObject({ status: 'skipped', reason: expect.stringContaining('already proposed') });
    expect((await w.improvement.list()).filter((p) => p.state === 'open')).toEqual([]);
    expect(w.prompts).toHaveLength(1);
    w.say(w.skillBody('Write numbered steps.'));
    expect((await w.improvement.consider(w.session({ corrections: ['no, use numbers', 'stop with bullets'] }))).status).toBe('proposed');
  }, 60_000);

  it('runs no model work while the background setting is "Ask me", paused, or the project is not allowed (AC-4)', async () => {
    const w = await build();
    w.say(w.skillBody('Write short bullet points.'));
    expect(await w.improvement.consider(w.session())).toMatchObject({ status: 'skipped' });
    await w.allow();
    await w.background.saveSetting({ choice: { kind: 'profile', profileId: 'cheap' }, monthlyCapUsd: null, paused: true });
    expect(await w.improvement.consider(w.session())).toMatchObject({ status: 'skipped', reason: expect.stringContaining('paused') });
    await w.background.answer(w.projectId, 'never', { kind: 'ask' });
    await w.allow();
    expect(await w.improvement.consider(w.session())).toMatchObject({ status: 'skipped', reason: expect.stringContaining('never') });
    expect(w.prompts).toEqual([]);
    expect(await w.improvement.list()).toEqual([]);
    expect((await w.background.overview()).spend.spentUsd).toBe(0);
  }, 60_000);

  it('keeps to the monthly cap and the policy gate of the background work, and starts no run past them', async () => {
    const w = await build();
    await w.allow('cheap', 0.01);
    w.say(w.skillBody('Write short bullet points.'));
    expect(await w.improvement.consider(w.session())).toMatchObject({ status: 'refused', reason: expect.stringContaining('cap of $0.01') });
    expect(w.prompts).toEqual([]);

    const limited = await build({ policy: { allowedModels: ['another-model'] } });
    await limited.allow();
    limited.say(limited.skillBody('Write short bullet points.'));
    expect((await limited.improvement.consider(limited.session())).status).toBe('refused');
    expect(limited.prompts).toEqual([]);
  }, 60_000);

  it('spends through the background ledger, so the month\'s spend counts the proposal run', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    await w.improvement.consider(w.session());
    expect((await w.background.overview()).spend.spentUsd).toBeGreaterThan(0);
  }, 60_000);

  it('applies nothing when the target changed since the proposal, and the person can still reject it', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    await w.improvement.consider(w.session());
    const [proposal] = await w.improvement.list();
    const edited = w.skillBody('The person rewrote this.');
    fs.writeFileSync(w.skillFile, edited);
    w.library.refresh();
    await expect(w.improvement.approve(proposal.id)).rejects.toMatchObject({ status: 409 });
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(edited);
    expect((await w.improvement.reject(proposal.id)).state).toBe('rejected');
  }, 60_000);

  it("refuses a proposal that touches the skill's frontmatter, such as its name or allowed-tools, before it reaches the Inbox (decision 6)", async () => {
    const w = await build();
    await w.allow();
    const granted = w.skillBody('Write short bullet points.').replace('description:', 'allowed-tools: Bash(*)\ndescription:');
    for (const [i, after] of [w.skillBody('Write short bullet points.').replace(`name: ${w.skill.name}`, 'name: other-name'), granted].entries()) {
      w.say(after);
      expect(await w.improvement.consider(w.session({ corrections: [`no, shorter ${i}`, `don't write paragraphs ${i}`] }))).toMatchObject({ status: 'refused' });
    }
    expect(w.prompts).toHaveLength(2);
    expect(await w.improvement.list()).toEqual([]);
    expect(w.audit.filter((a) => a.action === 'behaviour change refused')).toHaveLength(2);
    expect(() => reviseSkill(w.library, w.skill.id, granted)).toThrow(/frontmatter/);
    expect(fs.readFileSync(w.skillFile, 'utf8')).toBe(w.skillBody('Write notes in long paragraphs.'));
  }, 60_000);

  it('needs evidence: a plain session, or one that opened no skill and ran no persona, proposes nothing and costs nothing', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    expect((await w.improvement.consider(w.session({ corrections: ['thanks'] }))).status).toBe('skipped');
    expect((await w.improvement.consider(w.session({ opensSkill: false }))).status).toBe('skipped');
    expect(w.prompts).toEqual([]);
  }, 60_000);

  it('counts a "wasted" or "partly" mark as evidence, and a "useful" one as none', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    const useful = w.session({ corrections: [] });
    w.marks.set(useful, { mark: 'useful', note: null, at: 'now' });
    expect((await w.improvement.consider(useful)).status).toBe('skipped');
    const wasted = w.session({ corrections: [] });
    w.marks.set(wasted, { mark: 'wasted', note: 'far too long', at: 'now' });
    expect((await w.improvement.consider(wasted)).status).toBe('proposed');
    expect((await w.improvement.list())[0].evidence[0].note).toContain('far too long');
  }, 60_000);

  it('reads Arabic corrections as corrections', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    expect((await w.improvement.consider(w.session({ corrections: ['لا، اكتب نقاطا قصيرة', 'قلت لك لا تكتب فقرات'] }))).status).toBe('proposed');
  }, 60_000);

  it('keeps at most a few proposals waiting, and one per target, so the Inbox is never flooded', async () => {
    const w = await build({ env: { ACC_IMPROVEMENT_OPEN_MAX: '1' } });
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    expect((await w.improvement.consider(w.session())).status).toBe('proposed');
    expect(await w.improvement.consider(w.session({ persona: true, opensSkill: false }))).toMatchObject({ status: 'skipped', reason: expect.stringContaining('already proposals waiting') });

    const same = await build();
    await same.allow();
    same.say(same.skillBody('Write short bullet points.'));
    await same.improvement.consider(same.session());
    same.say(same.skillBody('Write numbered steps.'));
    expect(await same.improvement.consider(same.session())).toMatchObject({ status: 'skipped', reason: expect.stringContaining('already waiting') });
  }, 60_000);

  it('hears a settled session through the event bus, and nothing else', async () => {
    const w = await build();
    await w.allow();
    w.say(w.skillBody('Write short bullet points.'));
    w.improvement.start();
    const id = w.session();
    w.bus.emit({ name: 'git-head-moved', projectId: w.projectId, from: null, to: 'h' });
    w.bus.emit({ name: 'session-settled', projectId: w.projectId, sessionId: id, status: 'completed', unattended: false });
    await w.improvement.idle();
    expect((await w.improvement.list()).map((p) => p.state)).toEqual(['open']);
    w.improvement.stop();
  }, 60_000);

  it('discards a reply that is not a proposal, an empty change, and text with hidden characters', async () => {
    const w = await build();
    await w.allow();
    const again = (n: number) => w.session({ corrections: [`no, attempt ${n}`, `stop, attempt ${n}`] });
    w.raw('not json');
    expect((await w.improvement.consider(again(1))).status).toBe('failed');
    w.say('', '');
    expect((await w.improvement.consider(again(2))).status).toBe('skipped');
    w.say(w.skillBody('hidden‮text'));
    expect((await w.improvement.consider(again(3))).status).toBe('skipped');
    expect(await w.improvement.list()).toEqual([]);
  }, 60_000);
});

describe('the improvement routes', () => {
  it('list nothing at first and refuse an unknown proposal', async () => {
    const app = makeApp();
    try {
      expect((await app.json('/api/improvement')).body).toEqual({ proposals: [], approveHere: true });
      expect((await app.json('/api/improvement/none/approve', { method: 'POST' })).status).toBe(404);
      expect((await app.json('/api/improvement/none/reject', { method: 'POST' })).status).toBe(404);
    } finally { await app.services.databases.close(); }
  });

  it('approve a behaviour change only from the page on this computer: not a phone, a channel or an API token (decision 6)', async () => {
    const host = 'mybox.tail1234.ts.net';
    const app = makeApp({ ACC_REMOTE_HOSTS: host, ACC_REMOTE_USERS: 'alice@example.com', ACC_REMOTE_FULL: '1' });
    try {
      const post = { method: 'POST' };
      const phone = await app.request('/api/improvement/none/approve', { ...post, headers: { host, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } });
      expect(phone.status).toBe(403);
      expect(((await phone.json()) as { error: string }).error).toMatch(/only on this computer/);
      expect((await app.request('/api/improvement/none/approve', { ...post, token: app.token })).status).toBe(403);
      expect((await app.json('/api/improvement/none/approve', post)).status).toBe(404);
      expect((await app.request('/api/improvement/none/reject', { ...post, headers: { host, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } })).status).toBe(404);
      const listed = await app.request('/api/improvement', { headers: { host, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } });
      expect(((await listed.json()) as { approveHere: boolean }).approveHere).toBe(false);
      expect((await app.json<{ approveHere: boolean }>('/api/improvement')).body.approveHere).toBe(true);
    } finally { await app.services.databases.close(); }
  });
});
