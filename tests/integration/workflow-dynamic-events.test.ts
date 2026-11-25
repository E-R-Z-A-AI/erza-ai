import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { InboxItem } from '../../contracts/inbox.ts';
import { resumeRoutes } from '../../server/src/features/workflows/resume-hook.ts';
import { signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../server/src/features/workflows/webhook.ts';
import { tempDir } from '../support/fixture.ts';
import { cel, dynamicWorld, edge, flowDef, model, set, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (...args: Parameters<typeof dynamicWorld>) => { const w = await dynamicWorld(...args); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const boom = () => flowDef([model('m', 'out', 'go')], [edge('start', 'm'), edge('m', 'end')], state('out'));

describe('onError', () => {
  it('continue goes on through next after a failed step; the failure stays in the step rows', async () => {
    const w = await world(() => { throw new Error('model down'); });
    const def = flowDef([model('m', 'out', 'go', { onError: 'continue' }), set('after', 'seen', '"yes"')], [edge('start', 'm'), edge('m', 'after'), edge('after', 'end')], state('out', 'seen'));
    const done = await w.until(await w.run(w.publish(def)), 'finished');
    expect(done.values.seen).toBe('yes');
    expect(done.steps.find((s) => s.nodeId === 'm')).toMatchObject({ state: 'failed', error: expect.stringContaining('model down') });
  }, 60_000);

  it('route sends the run down the named error port, and a missing edge or a next-less node does not validate', async () => {
    const w = await world(() => { throw new Error('model down'); });
    const def = flowDef([model('m', 'out', 'go', { onError: { route: 'error' } }), set('handled', 'seen', '"handled"')], [edge('start', 'm'), edge('m', 'end'), edge('m', 'handled', 'error'), edge('handled', 'end')], state('out', 'seen'));
    expect((await w.until(await w.run(w.publish(def)), 'finished')).values.seen).toBe('handled');
    const { validateWorkflow } = await import('../../server/src/features/workflows/validate.ts');
    const { LANG } = await import('../support/dynamic-world.ts');
    const approval = flowDef([{ id: 'ap', type: 'human.approval', config: { message: 'ok?' }, onError: 'continue' }], [edge('start', 'ap'), edge('ap', 'end', 'approved'), edge('ap', 'end', 'rejected')]);
    expect(validateWorkflow(approval, LANG).issues.map((i) => i.message).join(' ')).toContain('needs a next port');
  }, 60_000);
});

describe('error workflow', () => {
  const failing = (errorWorkflowId: string) => ({ ...boom(), settings: { errorWorkflowId } });

  it('starts the chosen workflow once with the failure details, and not at all for a run that succeeds', async () => {
    const w = await world((req) => { if (req.prompt.includes('Inputs: {"fail":true')) throw new Error('model down'); return 'ok'; });
    w.triggers.start();
    const handler = w.publish(flowDef([set('s', 'got', 'inputs.failure.reason')], [edge('start', 's'), edge('s', 'end')], state('got')), 'handler');
    const main = w.publish(failing(handler), 'Main');
    const failed = await w.until(await w.run(main, { fail: true }), 'failed');
    const started = await w.waitFor(async () => { const r = await w.runsOf(handler); return r.length ? r : null; });
    expect(started).toHaveLength(1);
    const run = await w.until(started[0].id, 'finished');
    expect(run.values.got).toContain('model down');
    expect(started[0].input).toMatchObject({ failure: { runId: failed.id, workflowId: main, workflowName: 'Main', nodeId: 'm' } });
    w.emit({ name: 'workflow-run-finished', runId: failed.id, workflowId: main, outcome: 'failed' });
    await new Promise((r) => setTimeout(r, 300));
    expect(await w.runsOf(handler)).toHaveLength(1);
    await w.until(await w.run(main, { fail: false }), 'finished');
    await new Promise((r) => setTimeout(r, 300));
    expect(await w.runsOf(handler)).toHaveLength(1);
  }, 90_000);

  it('an error workflow that fails does not start another error workflow, even itself', async () => {
    const w = await world(() => { throw new Error('model down'); });
    w.triggers.start();
    const self = 'self-handling';
    w.publish(failing(self), 'loop', undefined, self);
    await w.until(await w.run(self), 'failed');
    await w.waitFor(async () => (await w.runsOf(self)).length >= 2);
    await new Promise((r) => setTimeout(r, 600));
    const runs = await w.runsOf(self);
    expect(runs).toHaveLength(2);
    expect(await Promise.all(runs.map((r) => w.until(r.id, 'failed')))).toHaveLength(2);
  }, 90_000);
});

describe('flow.wait_event', () => {
  const waiter = (more: Record<string, unknown> = {}) => flowDef(
    [{ id: 'wait', type: 'flow.wait_event', config: { secret: 'HOOK', output: 'payload', urlOutput: 'url', ...more } }, set('got', 'seen', '"resumed"'), set('late', 'seen', '"timed-out"')],
    [edge('start', 'wait'), edge('wait', 'got'), edge('wait', 'late', 'timeout'), edge('got', 'end'), edge('late', 'end')],
    { payload: { schema: {}, reducer: 'last' }, url: { schema: {}, reducer: 'last' }, seen: { schema: {}, reducer: 'last' } },
  );
  const call = async (w: DynamicWorld, runId: string, body: unknown, over: { secret?: string; stale?: boolean; delivery?: string } = {}) => {
    const app = resumeRoutes({ workflows: w.store, runs: w.runs, service: w.service, secret: async () => 'hook-secret', windowMs: 60_000, bodyBytes: 10_000, bodyTimeoutMs: 1_000 });
    app.onError((e, c) => c.json({ error: e.message }, ((e as { status?: number }).status ?? 500) as 400));
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000) - (over.stale ? 3_600 : 0));
    const delivery = over.delivery ?? `d-${Math.random().toString(36).slice(2)}`;
    return app.request(`/hooks/workflows/runs/${runId}/resume/wait`, { method: 'POST', body: raw, headers: { [WEBHOOK_TIMESTAMP]: ts, [WEBHOOK_DELIVERY]: delivery, [WEBHOOK_SIGNATURE]: signWebhook(over.secret ?? 'hook-secret', ts, delivery, raw) } });
  };

  it('parks until a signed call arrives, keeps its body in state and offers the resume address in state', async () => {
    const w = await world();
    const id = await w.run(w.publish(waiter()));
    const parked = await w.until(id, 'waiting');
    expect(parked.values.url).toBe(`/hooks/workflows/runs/${id}/resume/wait`);
    expect(parked.openInterrupts).toEqual([]);
    expect((await call(w, id, { paid: true }, { secret: 'wrong' })).status).toBe(401);
    expect((await call(w, id, { paid: true }, { stale: true })).status).toBe(401);
    expect((await w.state(id)).status).toBe('waiting');
    expect((await call(w, id, { paid: true })).status).toBe(202);
    const done = await w.until(id, 'finished');
    expect(done.values).toMatchObject({ payload: { paid: true }, seen: 'resumed' });
    expect((await call(w, id, { paid: true })).status).toBe(404);
  }, 60_000);

  it('a second call for the same wait is refused and the first payload stands', async () => {
    const w = await world();
    const id = await w.run(w.publish(waiter()));
    await w.until(id, 'waiting');
    const [a, b] = await Promise.all([call(w, id, { n: 1 }), call(w, id, { n: 2 })]);
    expect([a.status, b.status].filter((s) => s === 202)).toHaveLength(1);
    expect([a.status, b.status].find((s) => s !== 202)).toBeGreaterThanOrEqual(404);
    const done = await w.until(id, 'finished');
    expect([{ n: 1 }, { n: 2 }]).toContainEqual(done.values.payload);
  }, 60_000);

  it('keeps waiting across a kill and resumes from the rows', async () => {
    const w = await world();
    const id = await w.run(w.publish(waiter()));
    await w.until(id, 'waiting');
    await w.kill();
    await w.service.sweep();
    expect((await call(w, id, { after: 'restart' })).status).toBe(202);
    expect((await w.until(id, 'finished')).values.payload).toEqual({ after: 'restart' });
  }, 60_000);

  it('goes down the timeout port when the time passes without a call, and a late call finds nothing', async () => {
    const w = await world();
    const id = await w.run(w.publish(waiter({ timeout: { amount: 1, unit: 'seconds' } })));
    await w.until(id, 'waiting');
    const done = await w.waitFor(async () => { await w.service.sweep(); const s = await w.state(id); return s.status === 'finished' ? s : null; });
    expect(done.values.seen).toBe('timed-out');
    expect(done.values.payload).toBeNull();
    expect((await call(w, id, {})).status).toBe(404);
  }, 60_000);
});

describe('new triggers', () => {
  const sink = (trigger: { type: string; config: unknown }) => flowDef([set('s', 'n', '"ran"')], [edge('start', 's'), edge('s', 'end')], state('n'), trigger);

  it('trigger.workflow_finished starts once per ending, honours the status filter, and the chain stops at the depth limit', async () => {
    const w = await world((req) => { if (req.prompt.includes('"fail":true')) throw new Error('down'); return 'ok'; });
    w.triggers.start();
    const source = w.publish(boom(), 'source');
    const onDone = w.publish(sink({ type: 'trigger.workflow_finished', config: { workflowId: source, status: 'finished' } }), 'on-done');
    const onFail = w.publish(sink({ type: 'trigger.workflow_finished', config: { workflowId: source, status: 'failed' } }), 'on-fail');
    const ok = await w.run(source);
    await w.until(ok, 'finished');
    const got = await w.waitFor(async () => { const r = await w.runsOf(onDone); return r.length ? r : null; });
    expect(got[0].input).toMatchObject({ runId: ok, workflowId: source, status: 'finished', chain: 1, output: { out: 'ok' } });
    w.emit({ name: 'workflow-run-finished', runId: ok, workflowId: source, outcome: 'finished' });
    await new Promise((r) => setTimeout(r, 300));
    expect(await w.runsOf(onDone)).toHaveLength(1);
    expect(await w.runsOf(onFail)).toHaveLength(0);
    const bad = await w.run(source, { fail: true });
    await w.until(bad, 'failed');
    await w.waitFor(async () => (await w.runsOf(onFail)).length === 1);
    expect(await w.runsOf(onDone)).toHaveLength(1);

    const again = w.publish(sink({ type: 'trigger.workflow_finished', config: { workflowId: 'self-chain' } }), 'chain', undefined, 'self-chain');
    await w.until(await w.run(again), 'finished');
    await new Promise((r) => setTimeout(r, 1_500));
    expect((await w.runsOf(again)).length).toBe(4);
  }, 90_000);

  it('trigger.inbox starts once for each new item of a chosen kind, and not for what was already waiting', async () => {
    const items: InboxItem[] = [{ id: 'old', kind: 'health', title: 'old', detail: '', since: '', tone: 'neutral', projectId: null, projectName: null, open: { label: '', view: 'inbox', projectId: null }, action: null, dismiss: null }];
    const w = await world(undefined, { inboxMs: 60 });
    const target = w.publish(sink({ type: 'trigger.inbox', config: { kinds: ['health'] } }), 'on-inbox');
    w.triggers.startInbox(async () => ({ items: [...items], counts: {} as never, total: items.length, unavailable: [] }));
    await new Promise((r) => setTimeout(r, 250));
    expect(await w.runsOf(target)).toHaveLength(0);
    items.push({ ...items[0], id: 'new1', title: 'Disk almost full' }, { ...items[0], id: 'other', kind: 'memory' });
    const runs = await w.waitFor(async () => { const r = await w.runsOf(target); return r.length ? r : null; });
    await new Promise((r) => setTimeout(r, 300));
    expect(await w.runsOf(target)).toHaveLength(1);
    expect(runs[0].input).toMatchObject({ id: 'new1', kind: 'health', title: 'Disk almost full' });
  }, 60_000);

  it('trigger.file starts once for a burst of changes, never for ignored paths, and again for a later change', async () => {
    const w = await world();
    const root = tempDir('files-trigger');
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    mkdirSync(path.join(root, 'node_modules'), { recursive: true });
    w.files.root = root;
    const target = w.publish({ ...sink({ type: 'trigger.file', config: { projectId: 'proj', folder: 'docs', extensions: ['md'] } }), settings: { singleRun: true } }, 'on-file');
    w.triggers.start();
    await new Promise((r) => setTimeout(r, 300));
    const file = path.join(root, 'docs', 'a.md');
    for (let i = 0; i < 4; i++) { writeFileSync(file, `v${i}`); await new Promise((r) => setTimeout(r, 15)); }
    writeFileSync(path.join(root, 'docs', 'skip.ignored'), 'x');
    writeFileSync(path.join(root, 'docs', 'notes.txt'), 'x');
    writeFileSync(path.join(root, 'node_modules', 'dep.md'), 'x');
    writeFileSync(path.join(root, 'outside.md'), 'x');
    const first = await w.waitFor(async () => { const r = await w.runsOf(target); return r.length ? r : null; });
    await new Promise((r) => setTimeout(r, 500));
    expect(await w.runsOf(target)).toHaveLength(1);
    expect(first[0].input).toMatchObject({ projectId: 'proj', path: 'docs/a.md', kind: expect.stringMatching(/created|changed/) });
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(file, 'later');
    await w.waitFor(async () => (await w.runsOf(target)).length === 2);
  }, 60_000);

  it('trigger.chat runs the workflow with the message and returns the state key it names as the reply; the same message id is one run', async () => {
    const w = await world((req) => `echo: ${/"message":"([^"]*)"/.exec(req.prompt)![1]}`);
    const id = w.publish(flowDef([model('m', 'answer', 'reply')], [edge('start', 'm'), edge('m', 'end')], state('answer'), { type: 'trigger.chat', config: { reply: 'answer' } }), 'chatty');
    const first = await w.triggers.chat(id, 'hello there', 'msg-1');
    expect(first).toMatchObject({ status: 'finished', reply: 'echo: hello there', failure: null });
    expect((await w.triggers.chat(id, 'hello there', 'msg-1'))!.runId).toBe(first!.runId);
    expect(await w.triggers.chat('no-such-workflow', 'hi')).toBeNull();
    expect(cel('x').lang).toBe('cel');
  }, 60_000);
});
