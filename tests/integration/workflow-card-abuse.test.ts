import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail } from '../../contracts/board.ts';
import type { WorkflowNode } from '../../contracts/workflows.ts';
import { workExchangePort } from '../../server/src/features/board/index.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';
import { draftOf } from '../support/workflow-manifest.ts';

const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const world = (env: Record<string, string> = {}) => { const w = projectWorld(env); worlds.push(w); return w; };
const cardsOf = (n: number, prefix: string) => `[${Array.from({ length: n }, (_, i) => `{"title": "${prefix} ${i}", "key": "${prefix}-${i}"}`).join(', ')}]`;
const create = (id: string, cards: string): WorkflowNode => ({ id, type: 'board.card.create', config: { cards: { lang: 'cel', src: cards }, output: id } });
const listed = async (w: ProjectWorld) => (await w.call<{ cards: BoardCard[] }>('/cards?limit=100')).body.cards;

describe('the board steps cannot pass the board\'s rules or their caps', () => {
  it('AC-S4: In progress is refused at save, done is read as In review, and the port refuses both', async () => {
    const w = world();
    const card = await w.add('Guarded');
    const id = await draftOf(w.app, projectFlow(w.projectId, [{ id: 'move', type: 'board.card', config: { card: card.id, status: 'in_progress' } }]));
    expect((await w.app.json(`/api/workflows/${id}/publish`, { method: 'POST' })).status).not.toBe(200);
    const asDone = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'move', type: 'board.card', config: { card: card.id, status: 'done' } }])));
    expect(asDone.failure).toBeNull();
    expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card.status).toBe('in_review');
    const port = workExchangePort(w.app.services.board, w.app.config);
    for (const to of ['done', 'in_progress']) await expect(port.settle(w.projectId, card.id, to as 'todo', null)).rejects.toThrow(/never moved to In progress or Done/);
    expect((await w.call<BoardCardDetail>(`/cards/${card.id}`)).body.card.status).toBe('in_review');
  });

  it('AC-S4: a card the person marked done, or a card of another project, fails the step and is not changed', async () => {
    const w = world();
    const done = await w.add('Finished');
    expect((await w.call(`/cards/${done.id}/done`, 'POST', {})).status).toBe(200);
    const reopen = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'move', type: 'board.card', config: { card: done.id, status: 'todo' } }])));
    expect(reopen.status).toBe('failed');
    expect(reopen.failure).toContain("person's own step");
    expect((await w.call<BoardCardDetail>(`/cards/${done.id}`)).body.card.status).toBe('done');

    const other = world();
    const foreign = await other.add('Not yours');
    for (const config of [{ card: foreign.id, status: 'blocked', reason: 'x' }, { card: foreign.id, comment: 'hello' }]) {
      const run = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'move', type: 'board.card', config }])));
      expect(run.status).toBe('failed');
      expect(run.failure).toContain('No such card in this project.');
    }
    const after = (await other.call<BoardCardDetail>(`/cards/${foreign.id}`)).body;
    expect(after.card.status).toBe('todo');
    expect(after.activity.filter((a) => a.kind === 'comment')).toEqual([]);
  });

  it('AC-S4: more cards than one step may make fails the step and makes none', async () => {
    const w = world({ ACC_WORKFLOW_CARDS_PER_STEP: '2' });
    const run = await w.run(await w.publish(projectFlow(w.projectId, [create('make', cardsOf(3, 'step'))])));
    expect(run.status).toBe('failed');
    expect(run.failure).toContain('at most 2 cards');
    expect(await listed(w)).toEqual([]);
  });

  it('AC-S4: a run with the runs it starts makes no more cards than the run cap', async () => {
    const w = world({ ACC_WORKFLOW_CARDS_PER_RUN: '3' });
    const same = await w.run(await w.publish(projectFlow(w.projectId, [create('first', cardsOf(2, 'a')), create('second', cardsOf(2, 'b'))])));
    expect(same.status).toBe('failed');
    expect(same.failure).toContain('at most 3 cards');
    expect((await listed(w)).map((c) => c.title).sort()).toEqual(['a 0', 'a 1']);

    const child = await w.publish(projectFlow(w.projectId, [create('make', cardsOf(2, 'child'))]));
    const parent = await w.run(await w.publish(projectFlow(w.projectId, [create('make', cardsOf(2, 'parent')), { id: 'sub', type: 'flow.subworkflow', config: { workflowId: child, output: 'sub' } }])));
    expect(parent.status).toBe('failed');
    expect((await listed(w)).map((c) => c.title).sort()).toEqual(['a 0', 'a 1', 'parent 0', 'parent 1']);
  });
});
