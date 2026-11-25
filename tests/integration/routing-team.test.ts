import { describe, expect, it } from 'vitest';
import type { Project, SessionRecord, TeamTask } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { TEAM_LEAD_ENV } from '../../server/src/shared/config.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { offerAsProfiles, scriptedProvider } from '../support/providers.ts';
import { choice } from '../support/routing.ts';

const held = new Map<string, { ctx: TurnContext; release: () => void }>();
const lead = scriptedProvider('lead', (ctx) => new Promise<void>((resolve) => {
  const id = ctx.mcpServers.flatMap((m) => (m.transport === 'stdio' ? [m.env[TEAM_LEAD_ENV]] : [])).find(Boolean) ?? 'none';
  held.set(id, { ctx, release: () => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); resolve(); } });
}), { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });
const worker = (id: string) => scriptedProvider(id, async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' }); });

async function setup() {
  const runtimes = [lead, worker('worker'), worker('helper')];
  const app = makeApp({ ACC_TEAM_MAX_PARALLEL: '3' }, runtimes);
  offerAsProfiles(app.services.agents, runtimes);
  app.services.routerDeps.choices = async () => [choice('worker', 'claude', 'claude-sonnet-5-5'), choice('helper', 'claude', 'claude-haiku-5-5')];
  const projectId = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('team-routing', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project.id;
  const started: SessionRecord = await app.services.stepTeam.start!(app.registry.require(projectId), 'lead', 'Build it', { title: 'Lead' }, { maxParallel: 3, allowedProfiles: ['worker', 'helper'], isolateChildren: false, budget: 20, allowDangerousChildren: false });
  const r = { body: { session: started } };
  await waitFor(async () => held.get(r.body.session.id));
  const delegate = (extra: Record<string, unknown>) => app.json<TeamTask & { error?: string }>(`/api/projects/${projectId}/tools/team/delegate`, { method: 'POST', body: { leadId: r.body.session.id, title: 'Part', instructions: 'fix the parser', ...extra } });
  return { app, delegate, leadId: r.body.session.id };
}

describe('team tasks, routed', () => {
  it('auto picks among the allowed profiles for the task and stamps the child', async () => {
    const t = await setup();
    const done = await t.delegate({ profileId: 'auto', doneWhen: 'tests pass' });
    expect(done.status, done.body.error).toBe(201);
    expect(done.body.profileId).toBe('worker');
    expect(t.app.sessions.get(done.body.sessionId)?.routing).toMatchObject({ source: 'team-task', chosen: 'worker', tier: 'standard' });
    held.get(t.leadId)?.release();
  }, 60_000);

  it('refuses a lead that names a profile below a floor a hard rule sets, naming one that qualifies', async () => {
    const t = await setup();
    const refused = await t.delegate({ profileId: 'helper', writes: ['src/auth/**'] });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/below the floor/);
    const allowed = await t.delegate({ profileId: 'helper', title: 'Small' });
    expect(allowed.status, allowed.body.error).toBe(201);
    held.get(t.leadId)?.release();
  }, 60_000);

  it('auto refuses when nothing allowed can be picked on its own', async () => {
    const t = await setup();
    t.app.services.routerDeps.choices = async () => [choice('helper', 'claude', 'claude-haiku-5-5')];
    expect((await t.delegate({ profileId: 'auto', writes: ['src/auth/**'] })).status).toBe(409);
    held.get(t.leadId)?.release();
  }, 60_000);
});
