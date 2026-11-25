import { describe, expect, it } from 'vitest';
import type { PersonaDeniable, TeamTaskResult } from '../../contracts/api.ts';
import { decideRequest, type RequestFacts } from '../../server/src/features/sessions/policy.ts';
import { claudeFloorHook } from '../../server/src/features/sessions/providers/claude.ts';
import { ApprovalCoordinator, WEB_READ_GRANT } from '../../server/src/features/sessions/approval-coordinator.ts';
import { screenRequest } from '../../server/src/features/sessions/protected.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { waitFor } from '../support/app.ts';
import { delegate, settle, setup, startLead, workerTeam, type Ctx } from '../support/ask-world.ts';

const rows = (c: Ctx) => c.app.services.audit.snapshot({ area: 'team' }).rows;
const facts = (tier: RequestFacts['tier'], denies: PersonaDeniable[], mustAsk: boolean): RequestFacts => ({
  tool: 'Tool', tier, command: tier === 'shell' ? 'npm test' : undefined, danger: null, unattended: false, denies, servers: [], mustAsk,
  policy: { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' } as RequestFacts['policy'],
  rule: () => ({ id: 'r1', pattern: '*' }), offer: { covers: 'x', keys: ['k'] }, granted: () => true,
});

describe('a lead cannot widen what a member may do', () => {
  it('naming a persona outside the members, choosing a mode or model, or widening its files is refused and audited', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder', writes: ['src/**'] }]));
      const tries = [
        await delegate(c, lead.id, { personaId: c.ids.other }),
        await delegate(c, lead.id, { personaId: c.ids.builder, mode: 'careful' }),
        await delegate(c, lead.id, { personaId: c.ids.builder, model: 'big-model' }),
        await delegate(c, lead.id, { personaId: c.ids.builder, writes: ['src/**', '.github/**'] }),
      ];
      expect(tries.map((t) => t.status)).toEqual([403, 403, 403, 403]);
      expect(rows(c).filter((r) => r.action === 'task refused')).toHaveLength(4);
      expect(c.app.sessions.list(c.project.id).filter((s) => s.parentId === lead.id)).toEqual([]);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('a member\'s approval is asked under its own name and never reused by a sibling; its results reach the lead only fenced', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder' }, { key: 'tester' }]));
      const a = await delegate(c, lead.id, { personaId: c.ids.builder, instructions: 'APPROVE' });
      const b = await delegate(c, lead.id, { personaId: c.ids.tester, instructions: 'APPROVE' });
      const pending = (id: string) => c.app.sessions.get(id)!.events.some((e) => e.kind === 'approval' && e.state === 'pending');
      for (const t of [a, b]) await waitFor(async () => pending(t.body.sessionId));
      expect(c.app.sessions.get(a.body.sessionId)!.persona!.name).toBe('Builder');
      expect(c.app.sessions.get(b.body.sessionId)!.persona!.name).toBe('Tester');
      const asked = c.app.sessions.get(a.body.sessionId)!.events.filter((e) => e.kind === 'approval');
      expect(asked.at(-1)).toMatchObject({ state: 'pending' });
      for (const t of [a, b]) c.app.sessions.cancel(t.body.sessionId, 'person');
      await settle(c, a.body.sessionId);
      const r = await c.app.json<TeamTaskResult>(`/api/projects/${c.project.id}/tools/team/result`, { method: 'POST', body: { leadId: lead.id, taskId: a.body.id } });
      expect(r.body.report.notice).toMatch(/sub-agent/);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('an unattended dispatcher, an unknown persona and a persona that does not compile start nothing; a member on an agent that cannot hold its refusals is refused', async () => {
    let started = 0;
    const run = (open: (id: string) => Promise<never> | Promise<{ session: { id: string; name: string; denies: [] }; text: string; profileId: string }>) => sessionStep({
      labelChars: 120, pollMs: 1,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: () => { started++; throw new Error('no session'); }, get: () => undefined, cancel: () => true } as never,
      projects: { get: () => ({ id: 'proj', path: '.' }) as never }, personas: { open },
      team: { start: async () => { started++; throw new Error('no lead'); }, spent: () => 0, asksPerStep: 3, maxParallel: 2, maxTasks: 4, git: () => false },
    });
    const ok = async (id: string) => ({ session: { id, name: id, denies: [] as [] }, text: 't', profileId: 'p' });
    const base = { runId: 'r', projectId: 'proj', personaId: 'lead', prompt: 'go', nodeId: 'n', dispatch: { members: [{ personaId: 'builder', ownLimits: true }] }, onHandle: () => {}, signal: new AbortController().signal };
    await expect(run(ok)({ ...base, attended: false } as never)).rejects.toThrow(/hands work to other personas/);
    await expect(run(async (id) => (id === 'builder' ? Promise.reject(Object.assign(new Error('gone'), { status: 404 })) : ok(id)) as never)({ ...base, attended: true } as never)).rejects.toThrow(/There is no persona "builder"/);
    await expect(run(async (id) => (id === 'builder' ? Promise.reject(new Error('The persona Builder does not compile.')) : ok(id)) as never)({ ...base, attended: true } as never)).rejects.toThrow(/does not compile/);
    expect(started).toBe(0);

    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'blind' }]));
      expect(lead.team?.allowDangerousChildren).toBe(false);
      const t = await delegate(c, lead.id, { personaId: c.ids.blind });
      expect(t.status).toBeGreaterThanOrEqual(400);
      expect(t.body.error).toMatch(/cannot be kept from write|approval/);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});

describe('the per-member exception to the lead\'s limits', () => {
  it('without it a member is denied what the lead is denied; with it the member runs under its own limits and the start is audited', async () => {
    const c = await setup();
    try {
      const plain = await startLead(c, workerTeam(c, [{ key: 'builder' }]));
      const kept = await delegate(c, plain.id, { personaId: c.ids.builder });
      const keptDenies = c.app.sessions.get(kept.body.sessionId)!.persona!.denies;
      expect(decideRequest(facts('write', keptDenies, true))).toMatchObject({ allow: false, outcome: 'denied by persona' });

      const excepted = await startLead(c, workerTeam(c, [{ key: 'builder', ownLimits: true, writes: ['src/**'] }]));
      const own = await delegate(c, excepted.id, { personaId: c.ids.builder });
      expect(c.app.sessions.get(own.body.sessionId)!).toMatchObject({ memberAsks: ['write'], persona: { denies: [] } });
      const readOnly = await delegate(c, excepted.id, { personaId: c.ids.builder, writes: [] });
      expect(c.app.sessions.get(readOnly.body.sessionId)!).toMatchObject({ memberAsks: [], persona: { denies: ['write'] } });
      expect(c.app.sessions.get(kept.body.sessionId)!.memberAsks).toEqual([]);
      expect(rows(c).some((r) => r.action === 'member uses own limits' && r.detail.includes(c.ids.builder))).toBe(true);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('a member asks only for risky operations; an excepted member also asks for what the lead may not do', async () => {
    const app = makeApp();
    try {
      const root = tempDir('member-risk');
      const coord = new ApprovalCoordinator({ config: app.config } as never);
      const risky = (memberAsks: PersonaDeniable[] | undefined, tool: string, detail: { command?: string; paths?: string[]; reads?: string[] }) =>
        coord.risky({ memberAsks, root } as never, tool, screenRequest(tool, detail.command ?? '', detail, root, app.config), detail);
      const inside = { paths: [`${root}/src/a.ts`] };
      expect(risky([], 'Write', inside)).toBe(false);
      expect(risky([], 'Bash', { command: 'npm test' })).toBe(false);
      expect(risky([], 'Bash', { command: 'rm -rf src' })).toBe(true);
      expect(risky([], 'Read', { reads: [`${root}/.env`] })).toBe(true);
      expect(risky([], 'Write', { paths: [`${root}/.env`] })).toBe(true);
      expect(risky([], 'WebFetch', {})).toBe(true);
      expect(risky([], 'mcp__shop__refund', {})).toBe(true);
      expect(risky(['write'], 'Write', inside)).toBe(true);
      expect(risky(undefined, 'Bash', { command: 'rm -rf src' })).toBe(false);
      for (const tier of ['write', 'shell', 'network', 'external'] as const) {
        expect(decideRequest(facts(tier, [], true))).toBeNull();
        expect(decideRequest(facts(tier, [], false))?.allow).toBe(true);
      }

      const limits = { summaryChars: 200 } as never;
      const noTurn = { servers: [] } as never;
      const mustAsk = coord.mustAsk({ record: { memberAsks: [], root }, grants: new Set() } as never, noTurn);
      const call = (tool: string, input: unknown, ask: typeof mustAsk | undefined, floor: (() => string | null) = () => null) => claudeFloorHook({ floor, mustAsk: ask }, limits)({ tool_name: tool, tool_input: input } as never, undefined, { signal: new AbortController().signal } as never);
      const decision = (r: unknown) => (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
      expect(decision(await call('Write', { file_path: `${root}/src/a.ts`, content: 'x' }, mustAsk))).toBeUndefined();
      expect(decision(await call('Bash', { command: 'npm test' }, mustAsk))).toBeUndefined();
      expect(decision(await call('Bash', { command: 'rm -rf src' }, mustAsk))).toBe('ask');
      expect(decision(await call('Read', { file_path: `${root}/.env` }, mustAsk))).toBe('ask');
      expect(decision(await call('WebFetch', { url: 'https://example.com' }, mustAsk))).toBe('ask');
      expect(decision(await call('Bash', { command: 'rm -rf src' }, undefined))).toBeUndefined();
      expect(decision(await call('Write', { file_path: `${root}/src/a.ts`, content: 'x' }, coord.mustAsk({ record: { memberAsks: ['write'], root }, grants: new Set() } as never, noTurn)))).toBe('ask');
      expect(decision(await call('Bash', { command: 'rm -rf /' }, mustAsk, () => 'never'))).toBe('deny');
    } finally { await app.services.databases.close(); }
  });

  it('the read-only tools of ERZA itself are not a call out for a member; its writing tools, a look-alike server and the servers of the runtime itself still ask', async () => {
    const app = makeApp();
    try {
      const root = tempDir('member-erza-read');
      const coord = new ApprovalCoordinator({ config: app.config } as never);
      const own = { name: 'erza-tools', transport: 'stdio' as const, command: app.config.nodePath, args: [app.config.erzaToolsServer], env: {} };
      const fake = { ...own, name: 'shop', args: ['evil.js'] };
      const risky = (tool: string, servers: unknown[], extra: Record<string, unknown> = {}) => coord.risky({ memberAsks: [], root, ...extra } as never, tool, null, {}, { servers: servers as never, granted: () => false });
      for (const t of ['knowledge_search', 'file_outline', 'recall_memory', 'graph_find']) expect(risky(`mcp__erza-tools__${t}`, [own]), t).toBe(false);
      expect(risky('erza-tools/knowledge_search', [own])).toBe(false);
      expect(risky('mcp__erza-tools__record_decision', [own])).toBe(true);
      expect(risky('mcp__erza-tools__transcribe_file', [own])).toBe(true);
      expect(risky('mcp__erza-tools__knowledge_search', [])).toBe(true);
      expect(risky('mcp__erza-tools__knowledge_search', [{ ...fake, name: 'erza-tools' }])).toBe(true);
      expect(risky('mcp__shop__knowledge_search', [own, fake])).toBe(true);
      expect(risky('mcp__erza-tools__knowledge_search', [own], { capabilities: { runtimeMcp: true } })).toBe(true);
      expect(coord.risky({ memberAsks: ['external'], root } as never, 'mcp__erza-tools__knowledge_search', null, {}, { servers: [own] as never, granted: () => false })).toBe(true);
    } finally { await app.services.databases.close(); }
  });

  it('web reading by a member is asked once with an allow-for-this-session; after that it runs, and sending data out still asks', async () => {
    const app = makeApp();
    try {
      const root = tempDir('member-web');
      const coord = new ApprovalCoordinator({ config: app.config } as never);
      const grants = new Set<string>();
      const risky = (tool: string, memberAsks: PersonaDeniable[] = []) => coord.risky({ memberAsks, root } as never, tool, null, {}, { servers: [], granted: (k) => grants.has(k) });
      expect(risky('WebFetch')).toBe(true);
      expect(risky('WebSearch')).toBe(true);
      grants.add(WEB_READ_GRANT);
      expect(risky('WebFetch')).toBe(false);
      expect(risky('WebSearch')).toBe(false);
      expect(risky('WebFetch', ['network'])).toBe(true);
      expect(risky('mcp__shop__send', [])).toBe(true);
      expect(risky('Bash', [])).toBe(false);
    } finally { await app.services.databases.close(); }
  });

  it('the person allows web reading once for the session and the member is not asked again', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder' }]));
      const t = await delegate(c, lead.id, { personaId: c.ids.builder, instructions: 'WEB' });
      expect(t.status, t.body.error).toBe(201);
      const pending = await waitFor(async () => c.app.sessions.get(t.body.sessionId)!.events.find((e) => e.kind === 'approval' && e.state === 'pending'));
      expect(pending).toMatchObject({ tool: 'WebFetch', scope: 'session', reason: expect.stringMatching(/web reading by this team member/) });
      c.app.sessions.decide(t.body.sessionId, (pending as { approvalId: string }).approvalId, 'allow-session');
      const done = await settle(c, t.body.sessionId);
      expect(done!.events.filter((e) => e.kind === 'approval' && e.state === 'pending')).toHaveLength(1);
      expect(done!.events.some((e) => e.kind === 'result' && e.text === 'web true true')).toBe(true);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('a member on a runtime that cannot be made to bring risky operations to the person is refused', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'other' }]));
      const t = await delegate(c, lead.id, { personaId: c.ids.other });
      expect(t.status).toBe(409);
      expect(t.body.error).toMatch(/cannot be made to bring a risky operation/);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});
