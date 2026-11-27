import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard } from '../../contracts/board.ts';
import type { RunItem } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { itemRetry } from '../../server/src/features/workflows/engine/item-retry.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { projectWorld, type ProjectWorld } from '../support/project-workflow.ts';
import { answer, askKid, ended, itemsOf, rollingLoop, startRun, waitAsk } from '../support/rolling.ts';

const PHONE = 'mybox.tail1234.ts.net';
const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

function world(): ProjectWorld {
  const w = projectWorld({ ACC_REMOTE_HOSTS: PHONE, ACC_REMOTE_USERS: 'alice@example.com', ACC_REMOTE_FULL: '1' }, tempDir('retry'));
  worlds.push(w);
  return w;
}

const status = async (w: ProjectWorld, card: BoardCard) => (await w.call<{ card: BoardCard }>(`/cards/${card.id}`)).body.card.status;
const retryPath = (runId: string, index: number) => `/api/workflow-runs/${runId}/items/${index}/retry?node=fan`;

// Two cards side by side; the first is rejected, so it fails while the second still waits and the run stays open.
async function failedFirst(w: ProjectWorld) {
  const a = await w.add('Secret title Alpha');
  const b = await w.add('Secret title Beta');
  const kid = await w.publish(askKid(w));
  const other = await w.publish(askKid(w));
  const runId = await startRun(w, await w.publish(rollingLoop(w, kid, { concurrency: 2, refill: null, items: JSON.stringify([a.id, b.id]) })));
  await waitAsk(w, runId, b.id);
  await answer(w, runId, a.id, 'reject');
  await waitFor(async () => (await itemsOf(w, runId))[0]?.status === 'failed' && (await status(w, a)) === 'blocked', 20_000);
  return { a, b, kid, other, runId };
}

describe('retry one item', () => {
  it('AC-54, AC-55, AC-S51: starts a failed item again as a new child run with the same card and input, counts the attempt, and the map takes the retry\'s result', async () => {
    const w = world();
    const { a, b, other, runId } = await failedFirst(w);
    const before = (await itemsOf(w, runId))[0];
    expect(before.attempts).toBe(1);
    const firstChild = await w.app.services.workflowRuns.runs.get(before.runId!);

    const r = await w.app.json<{ runId: string; attempts: number }>(retryPath(runId, 0), { method: 'POST', body: { input: { item: b.id }, cardId: b.id, workflowId: other, personaId: 'x' } });
    expect(r.status).toBe(200);
    expect(r.body.attempts).toBe(2);
    const child = await w.app.services.workflowRuns.runs.get(r.body.runId);
    expect(child?.parentRunId).toBe(runId);
    expect(child?.workflowId).toBe(firstChild?.workflowId);
    expect(child?.input).toEqual(firstChild?.input);
    expect(child?.item?.cardId).toBe(a.id);
    expect(child?.item?.rootRunId).toBe(before.runId);
    const now = (await itemsOf(w, runId))[0];
    expect([now.index, now.status, now.runId, now.attempts, now.error]).toEqual([0, 'running', r.body.runId, 2, null]);

    await expect(w.app.services.workflowRuns.service.start({ workflowId: child!.workflowId, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: w.projectId, item: { index: 0, label: null, parallel: false, cardId: a.id } })).rejects.toMatchObject({ status: 409 });
    expect((await w.app.json(retryPath(runId, 0), { method: 'POST' })).status).toBe(409);
    expect((await w.app.json(retryPath(runId, 1), { method: 'POST' })).status).toBe(409);

    await answer(w, runId, a.id, 'approve');
    await waitFor(async () => (await itemsOf(w, runId))[0]?.status === 'done', 20_000);
    expect((await w.app.services.workflowRuns.runs.get(runId))?.status).not.toBe('finished');
    await answer(w, runId, b.id, 'approve');
    const run = await ended(w, runId);
    expect(run.status).toBe('finished');
    expect(run.values.failed).toEqual([]);
    expect((run.values.items as { runId: string; status: string }[])[0]).toMatchObject({ runId: r.body.runId, status: 'done' });
    await waitFor(async () => (await status(w, a)) === 'in_review', 20_000);
    expect((await w.app.json(retryPath(runId, 0), { method: 'POST' })).status).toBe(409);
  }, 120_000);

  it('AC-S50: accepted only from the ERZA page on this computer; another scope, a done item and an ended run are refused; the audit holds ids only', async () => {
    const w = world();
    const { runId } = await failedFirst(w);
    expect((await w.app.json(retryPath(runId, 0), { method: 'POST', token: w.app.token })).status).toBe(403);
    expect((await w.app.json(retryPath(runId, 0), { method: 'POST', token: null })).status).toBe(401);
    const phone = await w.app.request(retryPath(runId, 0), { method: 'POST', headers: { host: PHONE, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } });
    expect(phone.status).toBe(403);
    expect((await itemsOf(w, runId))[0].status).toBe('failed');

    const foreign = await w.app.services.workflowRuns.runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope: { kind: 'client', id: 'c1' }, runAs: 'owner', trigger: null } });
    expect((await w.app.json(retryPath(foreign.id, 0), { method: 'POST' })).status).toBe(404);
    expect((await w.app.json(retryPath(runId, 9), { method: 'POST' })).status).toBe(404);
    expect((await w.app.json(`/api/workflow-runs/${runId}/items/0/retry?node=bad%20id`, { method: 'POST' })).status).toBe(400);

    expect((await w.app.json(retryPath(runId, 0), { method: 'POST' })).status).toBe(200);
    const rows = w.audit().filter((x) => x.action.startsWith('item retr'));
    expect(rows.some((x) => x.action === 'item retried' && x.detail.includes(runId))).toBe(true);
    expect(rows.some((x) => x.action === 'item retry refused')).toBe(true);
    for (const x of rows) expect(x.detail).not.toMatch(/Secret title|Alpha|Beta/);
    await w.app.services.workflowRuns.service.cancel(runId, PERSONAL_SCOPE, 'test over');
    await waitFor(async () => (await w.app.services.workflowRuns.runs.get(runId))?.status === 'cancelled', 20_000);
    expect((await w.app.json(retryPath(runId, 0), { method: 'POST' })).status).toBe(409);
  }, 120_000);

  it('starting an item whose run already exists, as after a restart, returns that run instead of refusing its open card', async () => {
    const w = world();
    const { b, runId } = await failedFirst(w);
    const wr = w.app.services.workflowRuns;
    const live = (await itemsOf(w, runId))[1].runId!;
    const row = await wr.runs.get(live);
    const key = (await (await wr.runs.database()).query<{ k: string }>('SELECT idempotency_key AS k FROM run WHERE id = $1', [live]))[0].k;
    const again = await wr.service.start({ workflowId: row!.workflowId, input: row!.input as Record<string, unknown>, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: w.projectId, parentRunId: runId, idempotencyKey: key, item: { index: 1, label: null, parallel: true, cardId: b.id } });
    expect(again).toBe(live);
  }, 60_000);

  it('a retry claimed but never tied to a run (a stop in between) is started when the map wakes, instead of waiting forever', async () => {
    const w = world();
    const { runId } = await failedFirst(w);
    const wr = w.app.services.workflowRuns;
    const key = (await wr.runs.maps.latestKey(runId, 'fan'))!;
    expect(await wr.runs.maps.claim(runId, key, 0, 'failed')).toBe(true);
    await wr.service.nudge(runId);
    await waitFor(async () => { const i = (await itemsOf(w, runId))[0]; return i.status === 'running' && !!i.runId; }, 20_000);
    expect((await itemsOf(w, runId))[0]).toMatchObject({ status: 'running', attempts: 2 });
  }, 60_000);

  it('AC-55: with nothing left in the tree budget the retry is refused with the reason and the item stays failed', async () => {
    const w = world();
    const { runId } = await failedFirst(w);
    const runs = w.app.services.workflowRuns.runs;
    let started = 0;
    const retry = itemRetry({ runs, dynamic: { startChild: async () => { started++; return 'never'; }, budgetLeft: async () => 0 }, childEnded: async () => {}, nudge: async () => {}, cancel: async () => {}, audit: () => {} });
    await expect(retry(runId, 'fan', 0, PERSONAL_SCOPE)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('budget') });
    expect(started).toBe(0);
    expect((await itemsOf(w, runId))[0]).toMatchObject({ status: 'failed', attempts: 1 });
  }, 60_000);

  describe('the map ending and a retry at the same moment', () => {
    // A retry built on the app's own store and start, with a hook at the point where the race lies.
    const retryWith = (w: ProjectWorld, hooks: { beforeClaim?: () => Promise<void>; beforeStart?: () => Promise<void>; attachFails?: boolean; endedFails?: boolean; audit?: (n: { action: string; detail: string }) => void }) => {
      const wr = w.app.services.workflowRuns;
      const maps = Object.create(wr.runs.maps, { claim: { value: async (...a: Parameters<typeof wr.runs.maps.claim>) => { await hooks.beforeClaim?.(); return wr.runs.maps.claim(...a); } }, restarted: { value: async (...a: Parameters<typeof wr.runs.maps.restarted>) => { if (hooks.attachFails) throw new Error('database gone'); return wr.runs.maps.restarted(...a); } } });
      const runs = Object.create(wr.runs, { maps: { value: maps } });
      return itemRetry({
        runs, audit: (n) => hooks.audit?.({ action: n.action, detail: n.detail ?? '' }), childEnded: async (id) => { if (hooks.endedFails) throw new Error('wake failed'); await wr.service.childEnded(id); }, nudge: (id) => wr.service.nudge(id), cancel: (id, scope, why) => wr.service.cancel(id, scope, why),
        dynamic: { startChild: async (r) => { await hooks.beforeStart?.(); return wr.service.start({ workflowId: r.workflowId, input: r.input, scope: r.parent.scope, actor: localOwner(), ...(r.parent.projectId ? { projectId: r.parent.projectId } : {}), parentRunId: r.parent.id, ...(r.parent.nodeId ? { parentNodeId: r.parent.nodeId } : {}), ...(r.key ? { idempotencyKey: r.key } : {}), trigger: { kind: 'event', id: `subworkflow:${r.parent.id}` }, from: 'node', ...(r.item ? { item: r.item } : {}) }); } },
      });
    };

    it('the map ends between the retry\'s read and its claim: the retry is refused and starts no run', async () => {
      const w = world();
      const { b, runId } = await failedFirst(w);
      const kidsBefore = (await w.app.services.workflowRuns.runs.childrenOf(runId)).length;
      const retry = retryWith(w, { beforeClaim: async () => { await answer(w, runId, b.id, 'approve'); await ended(w, runId); } });
      await expect(retry(runId, 'fan', 0, PERSONAL_SCOPE)).rejects.toMatchObject({ status: 409 });
      const run = await ended(w, runId);
      expect(run.status).toBe('finished');
      expect((run.values.items as RunItem[])[0]).toMatchObject({ status: 'failed', attempts: 1 });
      expect((await w.app.services.workflowRuns.runs.childrenOf(runId)).length).toBe(kidsBefore);
    }, 60_000);

    it('a retry sent while the map is closing, after it decided to end and before its result is kept, is refused and starts no run', async () => {
      const w = world();
      const { b, runId } = await failedFirst(w);
      const maps = w.app.services.workflowRuns.runs.maps;
      const close = maps.close.bind(maps);
      let during: Promise<unknown> | null = null;
      maps.close = async (r, k, n) => {
        const closed = await close(r, k, n);
        if (r === runId && !during) during = retryWith(w, {})(runId, 'fan', 0, PERSONAL_SCOPE).then(() => 'started', (e: { status?: number }) => e.status);
        if (r === runId) await during;
        return closed;
      };
      const kidsBefore = (await w.app.services.workflowRuns.runs.childrenOf(runId)).length;
      await answer(w, runId, b.id, 'approve');
      const run = await ended(w, runId);
      expect(await during).toBe(409);
      expect((run.values.items as RunItem[])[0]).toMatchObject({ status: 'failed', attempts: 1 });
      expect((await itemsOf(w, runId))[0]).toMatchObject({ status: 'failed', attempts: 1 });
      expect((await w.app.services.workflowRuns.runs.childrenOf(runId)).length).toBe(kidsBefore);
    }, 60_000);

    it('a started run that cannot be tied to its item is cancelled, the item stays failed, and the audit says so', async () => {
      const w = world();
      const { runId } = await failedFirst(w);
      const notes: { action: string; detail: string }[] = [];
      let child = '';
      const retry = retryWith(w, { attachFails: true, audit: (n) => notes.push(n), beforeStart: async () => {} });
      await expect(retry(runId, 'fan', 0, PERSONAL_SCOPE)).rejects.toThrow('database gone');
      const kids = await w.app.services.workflowRuns.runs.childrenOf(runId);
      child = /run (\S+) cancelled/.exec(notes.find((n) => n.action === 'item retry undone')?.detail ?? '')?.[1] ?? '';
      expect(child).not.toBe('');
      await waitFor(async () => kids.some((k) => k.id === child) && (await w.app.services.workflowRuns.runs.get(child))?.status === 'cancelled', 20_000);
      expect(notes.map((n) => n.action)).toEqual(['item retry undone']);
      expect((await itemsOf(w, runId))[0]).toMatchObject({ status: 'failed', attempts: 2 });
      const next = await retryWith(w, {})(runId, 'fan', 0, PERSONAL_SCOPE);
      expect(next.attempts).toBe(3);
      expect(next.runId).not.toBe(child);
    }, 60_000);

    it('a wake that fails after the run is tied to its item still reports the retry as started', async () => {
      const w = world();
      const { runId } = await failedFirst(w);
      const notes: { action: string; detail: string }[] = [];
      const again = await retryWith(w, { endedFails: true, audit: (n) => notes.push(n) })(runId, 'fan', 0, PERSONAL_SCOPE);
      expect(notes.map((n) => n.action)).toEqual(['item retried']);
      expect((await itemsOf(w, runId))[0]).toMatchObject({ status: 'running', runId: again.runId, attempts: 2 });
    }, 60_000);

    it('an index past the largest map, or not a safe whole number, is refused before any lookup', async () => {
      const w = world();
      const { runId } = await failedFirst(w);
      expect((await w.app.json(retryPath(runId, 99_999_999_999), { method: 'POST' })).status).toBe(404);
      expect((await w.app.json(`/api/workflow-runs/${runId}/items/1e400/retry?node=fan`, { method: 'POST' })).status).toBe(400);
      expect((await w.app.json(`/api/workflow-runs/${runId}/items/-1/retry?node=fan`, { method: 'POST' })).status).toBe(400);
    }, 60_000);

    it('the last item settles after the retry claimed: the map waits, and its result holds the retried run', async () => {
      const w = world();
      const { a, b, runId } = await failedFirst(w);
      const retry = retryWith(w, { beforeStart: async () => {
        await answer(w, runId, b.id, 'approve');
        await waitFor(async () => (await itemsOf(w, runId))[1]?.status === 'done', 20_000);
        await new Promise((r) => setTimeout(r, 500));
      } });
      const again = await retry(runId, 'fan', 0, PERSONAL_SCOPE);
      expect((await w.app.services.workflowRuns.runs.get(runId))?.status).not.toBe('finished');
      await answer(w, runId, a.id, 'approve');
      const run = await ended(w, runId);
      expect(run.status).toBe('finished');
      expect((run.values.items as RunItem[])[0]).toMatchObject({ runId: again.runId, status: 'done', attempts: 2 });
      expect(run.values.failed).toEqual([]);
    }, 60_000);
  });
});
