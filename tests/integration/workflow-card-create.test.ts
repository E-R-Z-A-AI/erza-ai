import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail } from '../../contracts/board.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';

const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });
const world = (env: Record<string, string> = {}) => { const w = projectWorld(env); worlds.push(w); return w; };
const create = (projectId: string, cards: string, extra: Record<string, unknown> = {}) => projectFlow(projectId, [{ id: 'make', type: 'board.card.create', config: { cards: { lang: 'cel', src: cards }, output: 'made', ...extra } }]);
const TWO = '[{"title": "Parse the specs", "key": "S-001/T-001", "labels": ["kit"], "criteria": ["it parses"], "spec": ".agents/specs/01.md"}, {"title": "Write the summary", "key": "S-001/T-002", "description": "One page."}]';
const listed = async (w: ProjectWorld) => (await w.call<{ cards: BoardCard[] }>('/cards?limit=100')).body.cards;

describe('board.card.create', () => {
  it('AC-4: makes the cards in Backlog by default, written as the app on behalf of the workflow, and audits only the count', async () => {
    const w = world();
    const id = await w.publish(create(w.projectId, TWO));
    const run = await w.run(id);
    expect(run.failure).toBeNull();
    const made = run.values.made as { id: string; number: number; key: string; created: boolean }[];
    expect(made.map((m) => [m.key, m.created])).toEqual([['S-001/T-001', true], ['S-001/T-002', true]]);
    const cards = await listed(w);
    expect(cards.map((c) => [c.title, c.status]).sort()).toEqual([['Parse the specs', 'backlog'], ['Write the summary', 'backlog']]);
    const detail = (await w.call<BoardCardDetail>(`/cards/${made[0].id}`)).body;
    expect(detail.card).toMatchObject({ labels: ['kit'], criteria: [expect.objectContaining({ text: 'it parses', state: 'open' })], links: expect.objectContaining({ spec: '.agents/specs/01.md' }) });
    expect(detail.activity.at(-1)?.actor).toEqual({ kind: 'app', id: `workflow:${id}` });
    const rows = w.audit().filter((r) => r.action === 'cards created by workflow');
    expect(rows).toEqual([expect.objectContaining({ projectId: w.projectId, detail: `run ${run.id}, workflow ${id}: 2 cards` })]);
    expect(JSON.stringify(rows)).not.toContain('Parse the specs');
  });

  it('AC-4: To do when asked; a second run with the same keys makes none; a key whose card the person removed is not made again', async () => {
    const w = world();
    const id = await w.publish(create(w.projectId, TWO, { status: 'todo' }));
    const first = (await w.run(id)).values.made as { id: string; number: number }[];
    expect((await listed(w)).map((c) => c.status)).toEqual(['todo', 'todo']);
    const again = await w.run(id);
    expect(again.values.made).toEqual([
      { id: first[0].id, number: first[0].number, key: 'S-001/T-001', created: false },
      { id: first[1].id, number: first[1].number, key: 'S-001/T-002', created: false },
    ]);
    expect(await listed(w)).toHaveLength(2);
    expect((await w.call(`/cards/${first[0].id}`, 'DELETE')).status).toBe(200);
    const third = await w.run(id);
    expect((third.values.made as { key: string; created: boolean }[]).map((m) => m.created)).toEqual([false, false]);
    expect((await listed(w)).map((c) => c.title)).toEqual(['Write the summary']);
  });

  it('AC-4: an invalid entry fails the step and makes no card', async () => {
    const w = world();
    for (const cards of ['[{"title": "Fine", "key": "a"}, {"title": "", "key": "b"}]', '[{"title": "No key"}]', '"not a list"', '[{"title": "A", "key": "k"}, {"title": "B", "key": "k"}]', '[{"title": "Done already", "key": "d", "status": "done"}]']) {
      const run = await w.run(await w.publish(create(w.projectId, cards)));
      expect(run.status, cards).toBe('failed');
    }
    const longTitle = `[{"title": "${'x'.repeat(300)}", "key": "long"}, {"title": "Short", "key": "short"}]`;
    expect((await w.run(await w.publish(create(w.projectId, longTitle)))).status).toBe('failed');
    expect(await listed(w)).toEqual([]);
  });
});
