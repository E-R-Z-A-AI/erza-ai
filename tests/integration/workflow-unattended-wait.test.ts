import { afterEach, describe, expect, it } from 'vitest';
import type { InboxResponse } from '../../contracts/inbox.ts';
import type { Project, SessionEvent, SessionRecord } from '../../contracts/api.ts';
import { WAITED_FOR_ANSWER, type RunItem } from '../../contracts/workflows.ts';
import { sessionCards } from '../../server/src/features/approval-channels/session-cards.ts';
import { linesFor } from '../../server/src/features/approval-channels/texts.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { scriptedProvider } from '../support/providers.ts';

const seen: string[] = [];
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
  const d = await ctx.requestApproval('Edit', 'notes.md', ctx.signal);
  seen.push(d.allow ? 'allow' : `deny: ${d.reason}`);
  if (ctx.signal.aborted) return;
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }] });

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const approvals = (r: SessionRecord) => r.events.filter((e): e is Approval => e.kind === 'approval');
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const pendingOf = (app: TestApp, id: string) => waitFor(async () => approvals(app.sessions.get(id)!).find((e) => e.state === 'pending'), 20_000);
async function project(app: TestApp, on: boolean) {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  if (on) expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { unattendedWait: true, confirmDangerous: true } })).status).toBe(200);
  return p;
}
// A step of a scheduled workflow run starts its session this way (engine/session-step.ts).
const workflowSession = (app: TestApp, projectId: string, waitMs = 60_000) => app.sessions.create(app.registry.get(projectId)!, 'asker', 'go', 'default', { unattended: true, origin: 'workflow', actor: 'app', approvalWaitMs: waitMs }).id;

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

describe('AC-42: requests in an unattended workflow run', () => {
  it("with unattendedWait on, a request waits in the Inbox and for Telegram, and the person's answer continues it", async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app, true);
    const id = workflowSession(app, p.id);
    const ask = await pendingOf(app, id);
    const inbox = (await app.json<InboxResponse>('/api/inbox')).body.items;
    expect(inbox.some((i) => i.kind === 'approval' && JSON.stringify(i).includes(ask.approvalId))).toBe(true);
    const item = inbox.find((i) => i.kind === 'approval' && JSON.stringify(i).includes(ask.approvalId))!;
    expect(item.dueAt).toBe(Date.parse(ask.at) + 60_000);
    const cards = sessionCards([app.sessions.get(id)!], linesFor('en'), (s) => app.sessions.approvalWaitMs(s));
    expect(cards.map((c) => [c.interruptId, c.dueAt])).toEqual([[ask.approvalId, Date.parse(ask.at) + 60_000]]);
    app.sessions.decide(id, ask.approvalId, 'allow');
    await settled(app, id);
    expect(seen.at(-1)).toBe('allow');
    expect(app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.some((r) => r.action === 'unattended request waits')).toBe(true);
  });

  it('unanswered within the wait, the request is refused and the session stops with the reason', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app, true);
    const id = workflowSession(app, p.id, 300);
    await pendingOf(app, id);
    const r = await settled(app, id);
    expect(seen.at(-1)).toContain(WAITED_FOR_ANSWER);
    expect(approvals(r).at(-1)).toMatchObject({ state: 'expired' });
    expect(r.status).toBe('limited');
    expect(JSON.stringify(r.events.filter((e) => e.kind === 'status'))).toContain(WAITED_FOR_ANSWER);
    expect(app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.some((x) => x.action === 'request wait passed')).toBe(true);
  });

  it('with it off, or with ACC_WORKFLOW_UNATTENDED_WAIT off, the request is refused at once as today', async () => {
    for (const [env, on] of [[{}, false], [{ ACC_WORKFLOW_UNATTENDED_WAIT: '0' }, true]] as const) {
      const app = makeApp(env, [asker]);
      const p = await project(app, on);
      const r = await settled(app, workflowSession(app, p.id));
      expect(approvals(r).find((e) => e.state !== 'pending')).toMatchObject({ state: 'denied', decidedBy: 'unattended' });
    }
  });

  it('the item whose request waited too long ends blocked while the others finish', async () => {
    const w = await dynamicWorld(undefined, { runtime: (r) => { if (r.prompt.includes('item b')) throw new Error(`The session limited: ${WAITED_FOR_ANSWER}: the request was refused and the step stopped.`); return 'ok'; } });
    worlds.push(w);
    const arr = { schema: { type: 'array' }, reducer: 'last' as const };
    const kid = w.publish(flowDef([{ id: 'work', type: 'agent.persona', config: { personaId: 'p1', prompt: 'item {{ inputs.item.name }}', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], state('out')), 'kid');
    const loop = w.publish(flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: kid, output: 'results', errors: 'failed', onItemError: 'collect-errors', itemsKey: 'items', concurrency: 1 } }], [edge('start', 'fan'), edge('fan', 'end')], { results: arr, failed: arr, items: arr }));
    const done = await w.until(await w.run(loop, { items: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] }), 'finished');
    expect((done.values.items as RunItem[]).map((i) => i.status)).toEqual(['done', 'blocked', 'done']);
  });

  it("a persona step's time limit is the step limit plus the wait, held to the maximum", async () => {
    const slow = (r: { approvalWaitMs?: number }) => new Promise<string>((ok) => setTimeout(() => ok(`waited ${r.approvalWaitMs}`), 400));
    const w = await dynamicWorld(undefined, { runtime: slow, engine: { stepTimeoutMs: 200, approvalWaitMs: 1_000, approvalWaitMaxMs: 2_000 } });
    worlds.push(w);
    const step = flowDef([{ id: 'work', type: 'agent.persona', config: { personaId: 'p1', prompt: 'go', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], state('out'));
    const done = await w.until(await w.run(w.publish(step, 'default-wait')), 'finished');
    expect(done.values.out).toBe('waited 1000');
    const capped = await w.until(await w.run(w.publish({ ...step, settings: { approvalWaitMinutes: 600 } }, 'capped')), 'finished');
    expect(capped.values.out).toBe('waited 2000');
  });
});
