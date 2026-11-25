import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard } from '../../contracts/board.ts';
import type { WorkflowResponse } from '../../contracts/workflows.ts';
import { waitFor } from '../support/app.ts';
import { git, tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';
import { projectWorld, type ProjectWorld } from '../support/project-workflow.ts';
import { answer, askKid, ended, itemsOf, openAsks, rollingLoop, startRun, waitAsk } from '../support/rolling.ts';
import { draftOf } from '../support/workflow-manifest.ts';
import { file, insertBefore, itemFlow, proofWorld, testOf, wavesLoop, type ProofWorld } from '../support/parallel-proof.ts';

const worlds: (ProjectWorld | ProofWorld)[] = [];
afterEach(async () => { delete process.env.GIT_TRACE2_EVENT; await Promise.all(worlds.splice(0).map((w) => w.close())); });

function world(env: Record<string, string> = {}): ProjectWorld {
  const w = projectWorld({ ACC_WORKFLOW_MAP_ROLLING: '1', ...env }, tempDir('rolling'));
  worlds.push(w);
  return w;
}

const kitCard = async (w: ProjectWorld, n: number) => (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: `S-001/T-00${n}` })).body.card;
const running = async (w: ProjectWorld, runId: string) => (await itemsOf(w, runId)).filter((i) => i.status === 'running').map((i) => i.cardId);

describe('rolling admission', () => {
  it('AC-50, AC-52: a freed place takes the next ready card in the same run, with its own index, label and card, never past the concurrency, and never twice', async () => {
    const w = world();
    const [a, b, c, d] = [await w.add('A'), await w.add('B'), await w.add('C'), await w.add('D')];
    const kid = await w.publish(askKid(w));
    const runId = await startRun(w, await w.publish(rollingLoop(w, kid, { first: 2, concurrency: 2 })));
    await waitAsk(w, runId, a.id);
    await waitAsk(w, runId, b.id);
    expect((await itemsOf(w, runId)).map((i) => i.cardId)).toEqual([a.id, b.id]);

    await answer(w, runId, a.id, 'approve');
    await waitAsk(w, runId, c.id);
    const items = await itemsOf(w, runId);
    expect(items.map((i) => [i.index, i.cardId, i.status])).toEqual([[0, a.id, 'done'], [1, b.id, 'running'], [2, c.id, 'running']]);
    expect(items[2].label).toMatch(/-\d+$/);
    expect(items[2].runId).not.toBe(items[1].runId);
    expect((await openAsks(w, runId)).has(d.id)).toBe(false);
    expect((await running(w, runId)).length).toBeLessThanOrEqual(2);

    const doneChild = items[0].runId!;
    await w.app.services.workflowRuns.service.childEnded(doneChild);
    await w.app.services.workflowRuns.service.childEnded(doneChild);
    expect((await itemsOf(w, runId)).length).toBe(3);

    await answer(w, runId, b.id, 'approve');
    await answer(w, runId, c.id, 'approve');
    await answer(w, runId, d.id, 'approve');
    const run = await ended(w, runId);
    expect(run.status).toBe('finished');
    const cards = (run.values.items as { cardId: string }[]).map((i) => i.cardId);
    expect(cards).toEqual([a.id, b.id, c.id, d.id]);
    expect(new Set(cards).size).toBe(cards.length);
  }, 120_000);

  it('AC-51: applies the Start rules unchanged: no closed kit task, no overlap with a card running in this map, and a card freed by a settled item joins in the same run', async () => {
    const w = world();
    writeKitTask(w.root, { id: 'T-001', state: 'ready', writes: ['src/a/**'] });
    writeKitTask(w.root, { id: 'T-002', state: 'ready', writes: ['src/a/x/**'] });
    writeKitTask(w.root, { id: 'T-003', state: 'ready', writes: ['docs/**'] });
    writeKitTask(w.root, { id: 'T-004', state: 'done', writes: ['web/**'] });
    const [one, two, three, closed] = [await kitCard(w, 1), await kitCard(w, 2), await kitCard(w, 3), await kitCard(w, 4)];
    const kid = await w.publish(askKid(w));
    const runId = await startRun(w, await w.publish(rollingLoop(w, kid, { first: 1, concurrency: 2 })));
    await waitAsk(w, runId, one.id);
    await waitAsk(w, runId, three.id);
    expect((await itemsOf(w, runId)).map((i) => i.cardId)).toEqual([one.id, three.id]);

    await answer(w, runId, one.id, 'approve');
    await waitAsk(w, runId, two.id);
    await answer(w, runId, three.id, 'approve');
    await answer(w, runId, two.id, 'approve');
    const run = await ended(w, runId);
    expect((run.values.items as { cardId: string }[]).map((i) => i.cardId)).toEqual([one.id, three.id, two.id]);
    expect((await w.call<{ card: BoardCard }>(`/cards/${closed.id}`)).body.card.status).not.toBe('in_review');
  }, 120_000);

  it('AC-52, AC-S52: never passes ACC_WORKFLOW_MAP_MAX or the cards per run, and never picks a card of another project, in Done or In progress', async () => {
    const w = world({ ACC_WORKFLOW_MAP_MAX: '3' });
    const cards = [await w.add('A'), await w.add('B'), await w.add('C'), await w.add('D')];
    const done = await w.add('Done already');
    await w.call(`/cards/${done.id}/done`, 'POST', {});
    const taken = await w.add('Taken by hand');
    await w.app.services.board.attach(w.projectId, taken.id, 'by-hand', null);
    const other = w.app.registry.add(tempDir('rolling-other')).id;
    await w.app.json(`/api/projects/${other}/board/cards`, { method: 'POST', body: { title: 'Elsewhere' } });
    const kid = await w.publish(askKid(w));
    const runId = await startRun(w, await w.publish(rollingLoop(w, kid, { first: 1, concurrency: 2 })));
    for (const c of cards.slice(0, 3)) await answer(w, runId, c.id, 'approve');
    const run = await ended(w, runId);
    expect((run.values.items as { cardId: string }[]).map((i) => i.cardId)).toEqual(cards.slice(0, 3).map((c) => c.id));

    const capped = world({ ACC_WORKFLOW_CARDS_PER_RUN: '2' });
    const few = [await capped.add('A'), await capped.add('B'), await capped.add('C')];
    const kid2 = await capped.publish(askKid(capped));
    const second = await startRun(capped, await capped.publish(rollingLoop(capped, kid2, { first: 1, concurrency: 2 })));
    for (const c of few.slice(0, 2)) await answer(capped, second, c.id, 'approve');
    expect(((await ended(capped, second)).values.items as { cardId: string }[]).map((i) => i.cardId)).toEqual(few.slice(0, 2).map((c) => c.id));
  }, 120_000);

  it('AC-53: with the setting off the map runs only its first wave, and the designer is warned that refill is off', async () => {
    const w = world({ ACC_WORKFLOW_MAP_ROLLING: '0' });
    const [a, b] = [await w.add('A'), await w.add('B')];
    const kid = await w.publish(askKid(w));
    const def = rollingLoop(w, kid, { first: 1, concurrency: 2 });
    const draft = (await w.app.json<WorkflowResponse>(`/api/workflows/${await draftOf(w.app, def)}`)).body;
    expect(draft.issues.some((i) => i.level === 'warning' && i.message.includes('ACC_WORKFLOW_MAP_ROLLING'))).toBe(true);
    const runId = await startRun(w, await w.publish(def));
    await answer(w, runId, a.id, 'approve');
    const run = await ended(w, runId);
    expect((run.values.items as { cardId: string }[]).map((i) => i.cardId)).toEqual([a.id]);
    expect((await w.call<{ card: BoardCard }>(`/cards/${b.id}`)).body.card.status).toBe(b.status);
  }, 60_000);

  it('AC-50, AC-51: a card whose blocker is merged into the run\'s branch mid-run joins that same map, in a copy of its own on its own branch, while a slow item still works', async () => {
    const w = await proofWorld({ ACC_WORKFLOW_MAP_ROLLING: '1' });
    worlds.push(w);
    await w.addTasks({
      perimeter: { title: 'Square perimeter', writes: ['src/square.ts', 'test/perimeter.test.ts'], edit: { 'src/square.ts': insertBefore('}\n', '  perimeter(): number { return 4 * this.side; }\n'), 'test/perimeter.test.ts': file(testOf('Square', 'square', 'assert.equal(new Square(1).perimeter(), 4);')) } },
      quick: { title: 'Units', writes: ['src/units.ts'], delayMs: 4000, edit: { 'src/units.ts': file('export const UNIT = 1;\n') } },
      slow: { title: 'Scale', writes: ['src/scale.ts'], delayMs: 14000, edit: { 'src/scale.ts': file('export const SCALE = 2;\n') } },
      after: { title: 'Square double', writes: ['src/double.ts'], blockedBy: ['perimeter'], edit: { 'src/double.ts': file("import { Square } from './square.ts';\n\nexport const double = (s: Square): number => 2 * s.perimeter();\n") } },
    });
    const def = wavesLoop(w, await w.publish(itemFlow(w)), { dependsOn: 'integrated' });
    const nodes = def.nodes.map((n) => (n.id === 'fan' ? { ...n, config: { ...(n.config as object), refill: { from: 'board.ready', config: { dependsOn: 'integrated' } } } } : n));
    const runId = await w.start({ ...def, nodes });
    const perimeterId = w.cards.get('perimeter')!.id;
    await waitFor(async () => (await itemsOf(w as unknown as ProjectWorld, runId)).some((i) => i.cardId === perimeterId && i.status === 'done'), 30_000);
    const branch = [...(await w.keyOfBranch(runId)).entries()].find(([, k]) => k === 'perimeter')![0];
    const into = w.runBranch(runId);
    const tree = git(w.root, 'merge-tree', '--write-tree', into, branch).trim();
    const commit = git(w.root, 'commit-tree', tree, '-p', into, '-p', branch, '-m', `Merge ${branch} into ${into}`).trim();
    git(w.root, 'update-ref', `refs/heads/${into}`, commit);

    const run = await w.finished(runId);
    expect(run.failure).toBeNull();
    const [slow, after] = [w.turns.find((t) => t.key === 'slow')!, w.turns.find((t) => t.key === 'after')!];
    expect(after.startedAt).toBeLessThan(slow.endedAt);
    const maps = w.app.services.workflowRuns.runs.maps;
    const one = await maps.rows(runId, (await maps.latestKey(runId, 'fan'))!);
    expect(one.map((r) => r.facts?.cardId)).toEqual(['perimeter', 'quick', 'slow', 'after'].map((k) => w.cards.get(k)!.id));
    expect(new Set(w.turns.filter((t) => t.key !== '?').map((t) => t.cwd)).size).toBe(4);
    expect((await w.keyOfBranch(runId)).size).toBe(4);
  }, 240_000);
});
