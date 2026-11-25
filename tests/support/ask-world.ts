import type { Persona, Project, SessionRecord, TeamSettings, TeamTask, TeamTaskResult } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { TEAM_LEAD_ENV } from '../../server/src/shared/config.ts';
import { makeApp, waitFor, type TestApp } from './app.ts';
import { offerAsProfiles, scriptedProvider } from './providers.ts';

export const held = new Map<string, TurnContext>();
export const leadRuntime = scriptedProvider('lead', (ctx) => new Promise<void>((resolve) => {
  const id = ctx.mcpServers.flatMap((m) => (m.transport === 'stdio' ? [m.env[TEAM_LEAD_ENV]] : [])).find(Boolean) ?? 'none';
  held.set(id, ctx);
  ctx.signal.addEventListener('abort', () => resolve(), { once: true });
}), { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });
// An advisor answers with its prompt's question in view; TRY makes it attempt a write, a command and a fetch first.
export const sageRuntime = scriptedProvider('sage', async (ctx) => {
  if (ctx.prompt.includes('FETCH')) {
    const web = await ctx.requestApproval('WebFetch', 'https://example.com', ctx.signal, undefined, {});
    ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: `fetch ${web.allow}`, costUsd: 0.4 });
    return;
  }
  if (ctx.prompt.includes('TRY')) {
    const write = await ctx.requestApproval('Write', 'src/a.ts', ctx.signal, undefined, { paths: [`${ctx.root}/src/a.ts`] });
    const shell = await ctx.requestApproval('Bash', 'rm -rf src', ctx.signal, undefined, { command: 'rm -rf src' });
    ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: `write ${write.allow} shell ${shell.allow}`, costUsd: 0.4 });
    return;
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'My opinion: ship it.', costUsd: 0.4 });
});

// A member: HOLD waits until stopped, APPROVE asks for a command, anything else reports at a cost.
export const builderRuntime = scriptedProvider('builder', async (ctx) => {
  if (ctx.prompt.includes('HOLD')) { await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true })); return; }
  if (ctx.prompt.includes('WEB')) {
    const first = await ctx.requestApproval('WebFetch', 'https://example.com/a', ctx.signal, { keys: ['WebFetch'], covers: 'every WebFetch call' }, {});
    const second = await ctx.requestApproval('WebSearch', 'erza', ctx.signal, { keys: ['WebSearch'], covers: 'every WebSearch call' }, {});
    ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: `web ${first.allow} ${second.allow}`, costUsd: 0.4 });
    return;
  }
  if (ctx.prompt.includes('APPROVE')) {
    const d = await ctx.requestApproval('Bash', 'npm test', ctx.signal, undefined, { command: 'npm test' });
    ctx.emit({ kind: 'result', ok: d.allow, subtype: d.allow ? 'success' : 'denied', text: d.allow ? 'tests ran' : 'refused', costUsd: 0.4 });
    return;
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'Built it.', costUsd: 0.4 });
}, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, forcesAsk: true } });
// No approvals reach ERZA, so a persona with refusals cannot run on it.
export const blindRuntime = scriptedProvider('blind', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' }); }, { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false } });

export interface Ctx { app: TestApp; project: Project; ids: Record<string, string> }

export async function setup(env: Record<string, string> = {}, folder?: string): Promise<Ctx> {
  const runtimes = [leadRuntime, sageRuntime, builderRuntime, blindRuntime];
  const app = makeApp(env, runtimes);
  offerAsProfiles(app.services.agents, runtimes);
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: folder ? { path: folder } : { name: 'Asks' } })).body.project;
  const ids: Record<string, string> = {};
  const rows: [string, string, string, string[]][] = [['lead', 'Planner', 'lead', ['write']], ['offline', 'Offline', 'lead', ['write', 'network']], ['sage', 'Sage', 'sage', []], ['other', 'Other', 'sage', []], ['builder', 'Builder', 'builder', []], ['tester', 'Tester', 'builder', []], ['blind', 'Blind', 'blind', []]];
  for (const [key, name, profileId, denies] of rows) {
    ids[key] = (await app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, profileId, denies, instructions: `## Role\n${name}.`, budgetUsdPerMonth: 7 } })).body.persona.id;
  }
  return { app, project, ids };
}

export const workerTeam = (c: Ctx, members: { key: string; writes?: string[]; ownLimits?: boolean }[], more: Partial<TeamSettings> = {}): TeamSettings => ({
  maxParallel: 3, allowedProfiles: [], isolateChildren: false, budget: 5, allowDangerousChildren: false, budgetUsd: 20,
  members: members.map((m) => ({ personaId: c.ids[m.key], name: m.key, role: 'worker' as const, writes: m.writes ?? [], ...(m.ownLimits ? { ownLimits: true } : {}) })), ...more,
});
export const delegate = (c: Ctx, leadId: string, body: Record<string, unknown>) => c.app.json<TeamTask & { error?: string }>(`/api/projects/${c.project.id}/tools/team/delegate`, { method: 'POST', body: { leadId, title: 'Part', instructions: 'do it', ...body } });
export const settle = (c: Ctx, id: string) => waitFor(async () => !c.app.sessions.isActive(id) && c.app.sessions.get(id));

export const advisorTeam = (c: Ctx, more: Partial<TeamSettings> = {}): TeamSettings => ({ maxParallel: 1, allowedProfiles: [], isolateChildren: false, budget: 2, allowDangerousChildren: false, members: [{ personaId: c.ids.sage, name: 'Sage', role: 'advisor', writes: [] }], budgetUsd: 5, ...more });

export async function startLead(c: Ctx, team: TeamSettings, as = 'lead'): Promise<SessionRecord> {
  const p = await c.app.services.personaDirectory.open(c.ids[as]!, { projectId: c.project.id });
  const record = await c.app.services.stepTeam.start!(c.app.registry.require(c.project.id), 'lead', 'Plan it', { persona: p.session, personaInstructions: p.text, unattended: false, origin: 'workflow', actor: 'app', title: 'Workflow step plan' }, team);
  await waitFor(async () => held.get(record.id));
  return record;
}

export const ask = (c: Ctx, leadId: string, body: Record<string, unknown>) => c.app.json<TeamTaskResult & { error?: string }>(`/api/projects/${c.project.id}/tools/team/ask`, { method: 'POST', body: { leadId, ...body } });
