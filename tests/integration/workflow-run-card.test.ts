import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard } from '../../contracts/board.ts';
import type { WorkflowNode } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { PersonaV2Wire } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { boardWorld, type BoardWorld } from '../support/board.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';
import { draftOf, publishApproved } from '../support/workflow-manifest.ts';

const worlds: (ProjectWorld | BoardWorld)[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const cel = (src: string) => ({ lang: 'cel' as const, src });
const set = (src: string): WorkflowNode => ({ id: 'work', type: 'data.set', config: { key: 'out', value: cel(src) } });
const kidFlow = (w: ProjectWorld, node: WorkflowNode) => { const d = projectFlow(w.projectId, [node]); return { ...d, state: { out: { schema: {}, reducer: 'last' as const } } }; };
const loop = (w: ProjectWorld, kid: string, ids: string[]) => { const d = projectFlow(w.projectId, [{ id: 'fan', type: 'flow.map', config: { items: cel(JSON.stringify(ids)), workflowId: kid, card: cel('item'), output: 'results', errors: 'failed', onItemError: 'collect-errors', concurrency: 1 } }]); return { ...d, settings: { ...d.settings, singleRun: true }, state: { ...d.state, failed: { schema: {}, reducer: 'last' as const } } }; };
const status = async (w: ProjectWorld, card: BoardCard) => (await w.call<{ card: BoardCard }>(`/cards/${card.id}`)).body.card.status;
const startOn = (w: ProjectWorld, kid: string, cardId: string) => w.app.services.workflowRuns.service.start({ workflowId: kid, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: w.projectId, item: { index: 0, label: null, parallel: false, cardId } });

describe('a run with a card', () => {
  it('AC-26: passes the board\'s admission, moves its card at its end, and a second run on the same card is refused', async () => {
    const w = projectWorld();
    worlds.push(w);
    const good = await w.add('Works');
    const bad = await w.add('Breaks');
    const ok = await w.publish(kidFlow(w, set('"done"')));
    const fails = await w.publish(kidFlow(w, set('int("not a number")')));
    await w.run(await w.publish(loop(w, ok, [good.id])));
    await w.run(await w.publish(loop(w, fails, [bad.id])));
    await waitFor(async () => (await status(w, good)) === 'in_review' && (await status(w, bad)) === 'blocked', 20_000);
    expect(w.audit().some((a) => a.action === 'card changed by workflow' && a.detail.includes(`card ${good.id} to in_review`))).toBe(true);

    const busy = await w.add('Busy');
    const slow = await w.publish(projectFlow(w.projectId, [{ id: 'hold', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }]));
    const first = await startOn(w, slow, busy.id);
    await expect(startOn(w, slow, busy.id)).rejects.toMatchObject({ status: 409, code: 'card-open' });
    const results = await w.run(await w.publish(loop(w, slow, [busy.id])));
    expect(results.values.failed).toEqual([{ index: 0, error: expect.stringContaining('already has a workflow run going') }]);
    await w.app.services.workflowRuns.service.cancel(first, PERSONAL_SCOPE, 'test over');
    await waitFor(async () => (await status(w, busy)) === 'todo', 20_000);
  }, 120_000);

  it('AC-30: the run route starts a workflow on a card the person picked, through the same admission', async () => {
    const w = projectWorld();
    worlds.push(w);
    const card = await w.add('Picked');
    const kid = await w.publish(kidFlow(w, set('"done"')));
    const start = () => w.app.json<{ runId: string }>(`/api/workflows/${kid}/runs`, { method: 'POST', body: { input: {}, projectId: w.projectId, cardId: card.id } });
    const started = await start();
    expect(started.status).toBe(201);
    expect((await w.app.services.workflowRuns.runs.get(started.body.runId))?.item?.cardId).toBe(card.id);
    await waitFor(async () => (await status(w, card)) === 'in_review', 20_000);
    expect((await start()).status).toBe(409);
  }, 60_000);

  it('the end of a run leaves a card alone when its last session was started by the person, not by the run', async () => {
    const w = projectWorld();
    worlds.push(w);
    const card = await w.add('Taken over');
    const slow = await w.publish(projectFlow(w.projectId, [{ id: 'hold', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }]));
    const run = await startOn(w, slow, card.id);
    await w.app.services.board.attach(w.projectId, card.id, 'by-hand-session', null);
    const before = await status(w, card);
    await w.app.services.workflowRuns.service.cancel(run, PERSONAL_SCOPE, 'test over');
    await waitFor(async () => (await w.app.services.workflowRuns.runs.get(run))?.status === 'cancelled', 20_000);
    await new Promise((r) => setTimeout(r, 500));
    expect(await status(w, card)).toBe(before);
    expect(w.audit().some((a) => a.action === 'card changed by workflow' && a.detail.includes(`card ${card.id}`))).toBe(false);
  }, 60_000);

  it('AC-S24: a workflow start on a card passes no review or spend limit a person\'s Start would stop, and has no override; a done card is refused', async () => {
    const w = projectWorld({ ACC_AGILE_REVIEW_LIMIT: '1' });
    worlds.push(w);
    const kid = await w.publish(kidFlow(w, set('"done"')));
    const reviewing = await w.add('In review');
    await w.call(`/cards/${reviewing.id}/move`, 'POST', { status: 'in_review' });
    const next = await w.add('Next');
    expect((await w.call(`/cards/${next.id}/start-plan`, 'POST', { override: { reason: 'customer waits' } })).status).toBe(200);
    await expect(startOn(w, kid, next.id)).rejects.toMatchObject({ status: 409, code: 'review-full' });
    await expect(startOn(w, kid, reviewing.id)).rejects.toMatchObject({ status: 409 });
    expect(await status(w, next)).toBe('todo');
  }, 60_000);

  it('a persona step never takes a card the person marked done or started by hand, and still starts on a card that waits', async () => {
    const replies = scriptedProvider('replies', async (ctx: TurnContext) => { ctx.emit({ kind: 'text', text: 'done' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
    const w = boardWorld({}, undefined, undefined, [replies]);
    worlds.push(w);
    const persona = (await w.app.json<{ persona: PersonaV2Wire }>('/api/personas', { method: 'POST', body: { name: 'Builder', instructions: 'Work.', profileId: 'replies', denies: ['write'] } })).body.persona.id;
    const def = projectFlow(w.projectId, [{ id: 'ask', type: 'human.approval', config: { message: 'Go on?' } }, { id: 'work', type: 'agent.persona', config: { personaId: persona, prompt: 'build it', output: 'out' } }]);
    const id = await draftOf(w.app, { ...def, edges: [...def.edges.filter((e) => e.from !== 'ask'), { from: 'ask', fromPort: 'approved', to: 'work', toPort: 'in' }, { from: 'ask', fromPort: 'rejected', to: 'end', toPort: 'in' }] }, 'Card step');
    await publishApproved(w.app, id);
    const runs = w.app.services.workflowRuns;
    const run = async (cardId: string, meanwhile: () => Promise<unknown>) => {
      const runId = await runs.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: w.projectId, item: { index: 0, label: null, parallel: false, cardId } });
      const ask = await waitFor(async () => (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run.openInterrupts[0], 20_000);
      await meanwhile();
      await runs.service.answer(runId, PERSONAL_SCOPE, ask.id, 'approve', undefined, localOwner());
      return waitFor(async () => { const r = (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run; return r.status === 'finished' || r.status === 'failed' ? r : null; }, 20_000);
    };
    const state = async (card: BoardCard) => (await w.call<{ card: BoardCard }>(`/cards/${card.id}`)).body.card;

    const done = await w.add('Done meanwhile');
    const finished = await run(done.id, () => w.call(`/cards/${done.id}/done`, 'POST', {}));
    expect(finished.failure).toContain('The person has this card.');
    expect((await state(done)).status).toBe('done');

    const taken = await w.add('Taken meanwhile');
    const byHand = await run(taken.id, () => w.app.services.board.attach(w.projectId, taken.id, 'by-hand-session', null));
    expect(byHand.failure).toContain('The person has this card.');
    expect((await state(taken)).sessionIds).toEqual(['by-hand-session']);

    const waiting = await w.add('Waits');
    expect((await run(waiting.id, async () => {})).failure).toBeNull();
    expect((await state(waiting)).status).toBe('in_review');
  }, 90_000);
});
