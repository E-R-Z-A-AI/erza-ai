import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCardDetail } from '../../contracts/board.ts';
import type { WorkflowNode } from '../../contracts/workflows.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';

const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const world = () => { const w = projectWorld(); worlds.push(w); return w; };
const step = (config: Record<string, unknown>): WorkflowNode => ({ id: 'move', type: 'board.card', config });

describe('board.card', () => {
  it('AC-5: moves a named card to To do, Blocked or In review and adds a comment', async () => {
    const w = world();
    const card = await w.add('Review the parser', { status: 'backlog' });
    const status = async () => (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body;
    const move = async (config: Record<string, unknown>) => w.run(await w.publish(projectFlow(w.projectId, [step({ card: card.id, ...config })])));
    expect((await move({ status: 'todo' })).failure).toBeNull();
    expect((await status()).card.status).toBe('todo');
    expect((await move({ status: 'blocked', reason: 'Waits on the API' })).failure).toBeNull();
    expect((await status()).card).toMatchObject({ status: 'blocked', blockedReason: 'Waits on the API' });
    const run = await move({ status: 'in_review', comment: 'The review passed.' });
    expect(run.failure).toBeNull();
    const detail = await status();
    expect(detail.card.status).toBe('in_review');
    expect(detail.activity).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'comment', text: 'The review passed.', actor: { kind: 'app' } })]));
    expect(w.audit().find((r) => r.action === 'card changed by workflow')).toMatchObject({ projectId: w.projectId, detail: `run ${run.id}: card ${card.id} to in_review, with a comment` });
  });

  it('AC-5: a stored config with done moves the named card to In review', async () => {
    const w = world();
    const card = await w.add('Old step');
    const run = await w.run(await w.publish(projectFlow(w.projectId, [step({ card: card.id, status: 'done', title: 'Finished by the old step' })])));
    expect(run.failure).toBeNull();
    const detail = (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body;
    expect(detail.card.status).toBe('in_review');
    expect(detail.activity).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'comment', text: 'Finished by the old step' })]));
  });

  it('AC-5: without a card, in a run that has none, the step fails with the reason', async () => {
    const w = world();
    const run = await w.run(await w.publish(projectFlow(w.projectId, [step({ status: 'todo' })])));
    expect(run.status).toBe('failed');
    expect(run.failure).toContain('This run has no card; name one.');
  });
});
