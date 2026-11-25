import { describe, expect, it } from 'vitest';
import { TEAM_LEAD_ENV, TEAM_TOOLS_ENV } from '../../server/src/shared/config.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { advisorTeam, ask, delegate, held, settle, setup, startLead, workerTeam, type Ctx } from '../support/ask-world.ts';

const rows = (c: Ctx) => c.app.services.audit.snapshot({ area: 'team' }).rows;

describe('a persona step that asks another persona', () => {
  it('gets ask_persona and only that; an ask starts a child as the asked persona and returns its fenced answer; an unlisted persona is refused', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, advisorTeam(c));
      const env = held.get(lead.id)!.mcpServers.flatMap((m) => (m.transport === 'stdio' ? [m.env] : [])).find((e) => e[TEAM_LEAD_ENV]);
      expect(env?.[TEAM_TOOLS_ENV]).toBe('ask');
      expect(held.get(lead.id)!.prompt).toContain('ask_persona');

      const r = await ask(c, lead.id, { personaId: c.ids.sage, question: 'Should we ship?' });
      expect(r.status, r.body.error).toBe(200);
      expect(r.body.report.text).toContain('<untrusted-content source="report of ask-');
      expect(r.body.report.text).toContain('My opinion: ship it.');
      const child = c.app.sessions.get(r.body.task.sessionId)!;
      expect(child).toMatchObject({ parentId: lead.id, persona: { id: c.ids.sage, name: 'Sage', budgetUsdPerMonth: 7 } });
      expect(child.team).toBeUndefined();
      expect(child.persona!.denies).toEqual(expect.arrayContaining(['write', 'shell', 'external']));
      expect(rows(c).some((x) => x.action === 'persona asked' && x.detail.includes(c.ids.sage))).toBe(true);

      const outside = await ask(c, lead.id, { personaId: c.ids.other, question: 'And you?' });
      expect(outside.status).toBe(403);
      expect(rows(c).some((x) => x.action === 'task refused' && x.detail.includes(c.ids.other))).toBe(true);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('stops at the asks a step may make, and counts each ask on the run budget and the step cost', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, advisorTeam(c, { budget: 2 }));
      expect((await ask(c, lead.id, { personaId: c.ids.sage, question: 'one' })).status).toBe(200);
      expect((await ask(c, lead.id, { personaId: c.ids.sage, question: 'two' })).status).toBe(200);
      expect((await ask(c, lead.id, { personaId: c.ids.sage, question: 'three' })).status).toBe(429);
      expect(c.app.services.stepTeam.spent!(lead.id)).toBeCloseTo(0.8);

      const poor = await startLead(c, advisorTeam(c, { budgetUsd: 0.3 }));
      const first = await ask(c, poor.id, { personaId: c.ids.sage, question: 'one' });
      expect(c.app.sessions.get(first.body.task.sessionId)!.events.length).toBeGreaterThan(0);
      const second = await ask(c, poor.id, { personaId: c.ids.sage, question: 'two' });
      expect(second.status).toBe(429);
      expect(second.body.error).toMatch(/run budget/);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});

describe('an ask and a running member share the run budget', () => {
  it('a running member holds its reservation, so an ask cannot spend the same money', async () => {
    const c = await setup({ ACC_UNATTENDED_MAX_BUDGET_USD: '1' });
    try {
      const team = workerTeam(c, [{ key: 'builder' }], { budgetUsd: 1 });
      const lead = await startLead(c, { ...team, members: [...team.members!, ...advisorTeam(c).members!] });
      const busy = await delegate(c, lead.id, { personaId: c.ids.builder, instructions: 'HOLD' });
      expect(busy.status, busy.body.error).toBe(201);
      const r = await ask(c, lead.id, { personaId: c.ids.sage, question: 'one' });
      expect(r.status).toBe(429);
      expect(r.body.error).toMatch(/run budget/);
      c.app.sessions.cancel(busy.body.sessionId, 'person');
      await settle(c, busy.body.sessionId);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});

describe('asking in a run nobody started by hand', () => {
  it('starts nothing and names the reason; the validator warns at publish', async () => {
    let started = 0;
    const run = sessionStep({
      labelChars: 120, pollMs: 1,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: () => { started++; throw new Error('no session'); }, get: () => undefined, cancel: () => true } as never,
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async (id) => ({ session: { id, name: id, denies: [] }, text: 't', profileId: 'lead' }) },
      team: { start: async () => { started++; throw new Error('no lead'); }, spent: () => 0, asksPerStep: 3, maxParallel: 2, maxTasks: 4, git: () => false },
    });
    const base = { runId: 'r', projectId: 'proj', personaId: 'p', prompt: 'go', nodeId: 'n', asks: ['sage'], onHandle: () => {}, signal: new AbortController().signal };
    await expect(run({ ...base, attended: false } as never)).rejects.toThrow(/run nobody started by hand/);
    expect(started).toBe(0);

    const def = (trigger: string) => ({
      schemaVersion: 1, inputs: { type: 'object' }, outputs: { type: 'object' }, state: { out: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
      nodes: [{ id: 'start', type: trigger, config: {} }, { id: 'p', type: 'agent.persona', config: { personaId: 'p', prompt: 'go', output: 'out', asks: ['sage'] } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'p', toPort: 'in' }, { from: 'p', fromPort: 'next', to: 'end', toPort: 'in' }],
    });
    const warned = (trigger: string) => validateWorkflow(def(trigger), celLanguage(2_000)).issues.filter((i) => /asks other personas/.test(i.message));
    expect(warned('trigger.manual')).toEqual([]);
    expect(warned('trigger.schedule')).toEqual([expect.objectContaining({ level: 'warning', nodeId: 'p' })]);
  });
});
