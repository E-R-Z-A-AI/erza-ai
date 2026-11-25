import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { codeOwner } from '../../server/src/features/executor/code-egress.ts';
import type { Config } from '../../server/src/shared/config.ts';
import os from 'node:os';
import path from 'node:path';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { failingReads } from '../support/get-sweep.ts';
import { launchServer, startServer, type ServerProcess } from '../support/server-process.ts';
import { counter, definition, edge, expr, publish, runState, sleep, startRun, until } from '../support/workflow-http.ts';

// The real server as its own process, killed the hard way (taskkill /F /T on Windows, SIGKILL elsewhere) while work is
// in flight, then started again on the same data folder. Steps call a local counter, so a step that ran twice shows.
const dockerUp = spawnSync('docker', ['image', 'inspect', 'node:24-slim'], { stdio: 'ignore' }).status === 0;
// The fake services the killed server calls listen on loopback, which the egress guard refuses unless named.
const ENV = { ACC_WORKFLOW_LEASE_MS: '1000', ACC_WORKFLOW_SWEEP_MS: '300', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost' };
const ENDED = ['finished', 'failed', 'cancelled'];
const running: ServerProcess[] = [];
const start = async (dir: string) => { const s = await startServer(dir, ENV); running.push(s); return s; };
afterEach(async () => { await Promise.all(running.splice(0).map((s) => s.stop())); });

let target: Awaited<ReturnType<typeof counter>>;
beforeAll(async () => { target = await counter({ '/slow': 8_000, '/each': 1_200, '/each-get': 1_200 }); });
afterAll(async () => { await target.close(); });
const post = (id: string, path: string) => ({ id, type: 'http.request', config: { method: 'POST', url: `${target.origin}${path}`, output: 'r' } });
const hit = (key: string) => target.hits[key] ?? 0;
const settled = (s: ServerProcess, id: string, ms = 30_000) => until(async () => { const r = await runState(s, id); return ENDED.includes(r.status) && r; }, ms, `run ${id} to end`);
const waiting = (s: ServerProcess, id: string) => until(async () => { const r = await runState(s, id); return r.status === 'waiting' && r; }, 15_000, `run ${id} to wait`);

describe('a hard kill of the server', () => {
  it('ends a step that was under way without repeating it, and says so', async () => {
    const dir = tempDir('crash-inflight');
    let s = await start(dir);
    const wf = await publish(s, 'Slow post', definition([post('call', '/slow')], [edge('start', 'call'), edge('call', 'end')], ['r']));
    const run = await startRun(s, wf);
    await until(async () => hit('POST /slow') === 1, 10_000, 'the call');
    await s.kill();

    s = await start(dir);
    const ended = await settled(s, run);
    expect(ended.status).toBe('failed');
    expect(ended.failure).toContain('may have run, so it was not repeated');
    expect(ended.steps.find((x: { nodeId: string }) => x.nodeId === 'call')).toMatchObject({ state: 'failed' });
    await sleep(1_500);
    expect(hit('POST /slow')).toBe(1);
  }, 120_000);

  it('keeps an approval answerable across kills, and a run goes on once, however often the server was killed', async () => {
    const dir = tempDir('crash-approval');
    let s = await start(dir);
    const wf = await publish(s, 'Ask first', definition(
      [{ id: 'ask', type: 'human.approval', config: { message: 'Go on?' } }, post('call', '/after-ask')],
      [edge('start', 'ask'), edge('ask', 'call', 'approved'), edge('ask', 'end', 'rejected'), edge('call', 'end')], ['r']));
    const run = await startRun(s, wf);
    const asked = await waiting(s, run);
    await s.kill();
    s = await start(dir);
    await s.kill();
    s = await start(dir);

    const after = await waiting(s, run);
    expect(after.openInterrupts.map((i: { id: string }) => i.id)).toEqual(asked.openInterrupts.map((i: { id: string }) => i.id));
    const inbox = (await s.api('/api/inbox')).body.items as { kind: string; detail: string }[];
    expect(inbox.filter((i) => i.kind === 'approval').map((i) => i.detail)).toContain('Go on?');

    const iid = after.openInterrupts[0].id;
    const answer = s.api(`/api/workflow-runs/${run}/interrupts/${iid}`, { method: 'POST', body: { decision: 'approve' } });
    await sleep(60);
    await s.kill();
    await answer.catch(() => {});
    s = await start(dir);
    const state = await until(async () => { const r = await runState(s, run); return (ENDED.includes(r.status) || r.openInterrupts.length > 0) && r; }, 20_000, 'the answer to be kept or handed back');
    if (state.status === 'waiting') {
      expect((await s.api(`/api/workflow-runs/${run}/interrupts/${iid}`, { method: 'POST', body: { decision: 'approve' } })).status).toBe(200);
    }
    const done = await settled(s, run);
    // The kill may land after the call began: then the run ends saying so, and the call was still made once.
    if (done.status === 'finished') expect(hit('POST /after-ask')).toBe(1);
    else { expect(done.failure).toContain('not repeated'); expect(hit('POST /after-ask')).toBeLessThanOrEqual(1); }
    expect((await s.api(`/api/workflow-runs/${run}/interrupts/${iid}`, { method: 'POST', body: { decision: 'approve' } })).status).toBe(409);
    await sleep(1_000);
    expect(hit('POST /after-ask')).toBeLessThanOrEqual(1);
  }, 180_000);

  it('goes on after a wait, a loop and a sub-workflow were cut off, and runs nothing twice', async () => {
    const dir = tempDir('crash-flow');
    let s = await start(dir);
    const wait = await publish(s, 'Wait', definition(
      [{ id: 'pause', type: 'flow.wait', config: { duration: { amount: 3, unit: 'seconds' } } }, post('call', '/after-wait')],
      [edge('start', 'pause'), edge('pause', 'call'), edge('call', 'end')], ['r']));
    const loopOf = (path: string, method: string) => definition(
      [{ id: 'each', type: 'flow.foreach', config: { items: expr('[1, 2, 3]'), item: 'x' } }, { id: 'call', type: 'http.request', config: { method, url: `${target.origin}${path}`, output: 'r' } }],
      [edge('start', 'each', 'next'), { from: 'each', fromPort: 'body', to: 'call', toPort: 'in' }, { from: 'call', fromPort: 'next', to: 'each', toPort: 'again' }, { from: 'each', fromPort: 'done', to: 'end', toPort: 'in' }], ['x', 'r']);
    const postLoop = await publish(s, 'Loop of posts', loopOf('/each', 'POST'));
    const getLoop = await publish(s, 'Loop of reads', loopOf('/each-get', 'GET'));
    const child = await publish(s, 'Child', definition(
      [{ id: 'pause', type: 'flow.wait', config: { duration: { amount: 3, unit: 'seconds' } } }, post('call', '/child')],
      [edge('start', 'pause'), edge('pause', 'call'), edge('call', 'end')], ['r']));
    const parent = await publish(s, 'Parent', definition(
      [{ id: 'sub', type: 'flow.subworkflow', config: { workflowId: child, output: 'r' } }, post('call', '/parent')],
      [edge('start', 'sub'), edge('sub', 'call'), edge('call', 'end')], ['r']));

    const runs = { wait: await startRun(s, wait), postLoop: await startRun(s, postLoop), getLoop: await startRun(s, getLoop), parent: await startRun(s, parent) };
    await until(async () => hit('POST /each') >= 2 && hit('GET /each-get') >= 2, 15_000, 'the loops to be under way');
    await s.kill();
    await sleep(3_500);

    s = await start(dir);
    const ended = Object.fromEntries(await Promise.all(Object.entries(runs).map(async ([k, id]) => [k, await settled(s, id, 40_000)])));
    expect(ended.wait.status).toBe('finished');
    expect(ended.parent.status).toBe('finished');
    expect(ended.getLoop.status).toBe('finished');
    expect(ended.postLoop.status).toBe('failed');
    expect(ended.postLoop.failure).toContain('not repeated');
    await sleep(1_500);
    expect(hit('POST /after-wait')).toBe(1);
    expect(hit('POST /child')).toBe(1);
    expect(hit('POST /parent')).toBe(1);
    expect(hit('POST /each')).toBe(2);
    expect(hit('GET /each-get')).toBeGreaterThanOrEqual(3);
    expect(hit('GET /each-get')).toBeLessThanOrEqual(4);
  }, 180_000);

  it('starts a run once for one idempotency key, before and after a kill', async () => {
    const dir = tempDir('crash-key');
    let s = await start(dir);
    const wf = await publish(s, 'Keyed', definition([{ id: 'pause', type: 'flow.wait', config: { duration: { amount: 2, unit: 'seconds' } } }], [edge('start', 'pause'), edge('pause', 'end')]));
    const first = await startRun(s, wf, { idempotencyKey: 'order-17' });
    await s.kill();
    s = await start(dir);
    expect(await startRun(s, wf, { idempotencyKey: 'order-17' })).toBe(first);
    expect(((await s.api('/api/workflow-runs')).body.runs as { workflowId: string }[]).filter((r) => r.workflowId === wf)).toHaveLength(1);
    expect((await settled(s, first)).status).toBe('finished');
  }, 120_000);

  it('counts a schedule that came due while ERZA was down once, and not again after a second kill', async () => {
    const dir = tempDir('crash-schedule');
    const repo = plainRepo('crash-schedule');
    let s = await start(dir);
    const projectId = (await s.api('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id as string;
    await s.api('/api/schedules', { method: 'POST', body: { projectId, title: 'Hourly', prompt: 'Summarize.', providerId: 'claude', cadence: { kind: 'interval', hours: 1 } } });
    await s.kill();
    const file = path.join(dir, 'schedules.json');
    const book = JSON.parse(fs.readFileSync(file, 'utf8')) as { schedules: Record<string, unknown>[] };
    Object.assign(book.schedules[0], { enabled: true, trust: { at: new Date().toISOString(), sessionId: 'earlier' }, lastDueAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
    fs.writeFileSync(file, JSON.stringify(book));

    const tick = { ACC_SCHEDULE_TICK_MS: '300' };
    const runsOf = async (server: ServerProcess) => ((await server.api('/api/schedules')).body.schedules[0].runs as { outcome: string }[]).length;
    s = await startServer(dir, { ...ENV, ...tick });
    running.push(s);
    const first = await until(async () => { const n = await runsOf(s); return n > 0 && n; }, 20_000, 'the missed runs to be logged');
    await sleep(1_500);
    const settledRuns = await runsOf(s);
    expect(settledRuns).toBeGreaterThanOrEqual(first);
    await s.kill();

    s = await startServer(dir, { ...ENV, ...tick });
    running.push(s);
    await sleep(2_500);
    expect(await runsOf(s)).toBe(settledRuns);
  }, 120_000);

  it.skipIf(!dockerUp)('leaves no sandbox container or network running after a kill, once ERZA is started again', async () => {
    const dir = tempDir('crash-docker');
    const owner = codeOwner({ dataDir: dir } as Config);
    const mine = (kind: 'ps' | 'network') => spawnSync('docker', kind === 'ps' ? ['ps', '-a', '--filter', `label=erza.code=${owner}`, '--format', '{{.Names}}'] : ['network', 'ls', '--filter', `label=erza.code=${owner}`, '--format', '{{.Name}}'], { encoding: 'utf8' }).stdout.trim();
    const config = { dataDir: dir } as Config;
    const leftFolders = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(`erza-code-${owner}-`) || n.startsWith(`erza-egress-${owner}-`));
    let s = await start(dir);
    try {
      const wf = await publish(s, 'Code', definition([{ id: 'c', type: 'code.run', config: { language: 'javascript', code: 'await new Promise((r) => setTimeout(r, 60000)); return "x";', minLevel: 2, output: 'out', egressHosts: ['example.com'], limits: { wallMs: 90_000 } } }], [edge('start', 'c'), edge('c', 'end')], ['out']));
      const run = await startRun(s, wf);
      await until(async () => mine('ps').includes('erza-code-') && mine('ps').includes('proxy'), 40_000, 'the sandbox and its proxy');
      await s.kill();
      expect(mine('ps')).not.toBe('');
      expect(leftFolders()).not.toEqual([]);
      s = await start(dir);
      await until(async () => mine('ps') === '' && mine('network') === '' && leftFolders().length === 0, 30_000, 'the left-over containers, networks and folders to be removed');
      expect((await settled(s, run)).failure).toContain('not repeated');
    } finally {
      for (const name of mine('ps').split('\n').filter(Boolean)) spawnSync('docker', ['rm', '-f', name]);
      for (const name of mine('network').split('\n').filter(Boolean)) spawnSync('docker', ['network', 'rm', name]);
    }
  }, 150_000);

  it('keeps every save it acknowledged and leaves no half-written store, when killed in the middle of a burst of saves', async () => {
    const dir = tempDir('crash-saves');
    let s = await start(dir);
    const made = await s.api('/api/workflows', { method: 'POST', body: { name: 'Draft' } });
    const id = made.body.workflow.id as string;
    const def = definition([], [edge('start', 'end')]);
    let revision = made.body.draft.revision as number;
    let acked = revision;
    let memories = 0;
    let stop = false;
    const drafts = (async () => {
      while (!stop) {
        const r = await s.api(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision, definition: def } }).catch(() => null);
        if (r?.status === 200) { revision = r.body.draft.revision; acked = revision; } else if (!r) return;
      }
    })();
    const notes = (async () => {
      while (!stop) {
        const r = await s.api('/api/memory/entries', { method: 'POST', body: { text: `Note number ${memories + 1} for the burst.`, kind: 'fact' } }).catch(() => null);
        if (r?.status === 201) memories += 1; else if (!r) return;
      }
    })();
    await until(async () => acked >= 8 && memories >= 3, 20_000, 'a burst of saves');
    await sleep(120);
    await s.kill();
    stop = true;
    await Promise.all([drafts, notes]);

    s = await start(dir);
    expect(((await s.api(`/api/workflows/${id}`)).body.draft.revision as number)).toBeGreaterThanOrEqual(acked);
    expect(((await s.api('/api/memory')).body.entries as unknown[]).length).toBeGreaterThanOrEqual(memories);
    expect(fs.readdirSync(dir).filter((n) => n.includes('.unreadable-'))).toEqual([]);
    expect(await failingReads(s)).toEqual([]);
  }, 120_000);

  it('boots on a folder it was killed on while starting, at any moment, and the work in it still finishes', async () => {
    const dir = tempDir('crash-boot');
    let s = await start(dir);
    const wf = await publish(s, 'Boot wait', definition(
      [{ id: 'pause', type: 'flow.wait', config: { duration: { amount: 2, unit: 'seconds' } } }, post('call', '/after-boot')],
      [edge('start', 'pause'), edge('pause', 'call'), edge('call', 'end')], ['r']));
    const run = await startRun(s, wf);
    await s.kill();
    for (const after of [0, 150, 400, 800, 1_300, 2_000, 2_800]) {
      const booting = await launchServer(dir, ENV);
      running.push(booting);
      await sleep(after);
      await booting.kill();
    }
    s = await start(dir);
    const ended = await settled(s, run, 40_000);
    await sleep(1_000);
    expect(fs.readdirSync(dir).filter((n) => n.includes('.unreadable-'))).toEqual([]);
    // A boot that got past the wait may have been killed with the POST in flight: that run must end saying so, never repeat it.
    if (ended.status === 'failed') {
      expect(ended.failure).toContain('may have run, so it was not repeated');
      expect(hit('POST /after-boot')).toBeLessThanOrEqual(1);
    } else {
      expect(ended.status).toBe('finished');
      expect(hit('POST /after-boot')).toBe(1);
    }
    expect((await s.api('/api/workflows')).status).toBe(200);
  }, 180_000);
});
