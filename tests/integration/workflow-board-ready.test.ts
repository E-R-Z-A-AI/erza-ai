import { afterEach, describe, expect, it } from 'vitest';
import type { BoardCard } from '../../contracts/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';

const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

function world(env: Record<string, string> = {}): ProjectWorld {
  const w = projectWorld(env, tempDir('board-ready'));
  worlds.push(w);
  return w;
}

const kitCard = async (w: ProjectWorld, n: number) => (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: `S-001/T-00${n}` })).body.card;
const wave = async (w: ProjectWorld, config: Record<string, unknown> = {}) => {
  const run = await w.run(await w.publish(projectFlow(w.projectId, [{ id: 'wave', type: 'board.ready', config: { ...config, output: 'wave' } }])));
  expect(run.status).toBe('finished');
  return (run.values.wave as { cardId: string; writes: string[] }[]);
};

describe('board.ready', () => {
  it('AC-20: returns what the board\'s Start rules allow, skips overlapping cards, keeps the review limit and is capped by free copies', async () => {
    const w = world({ ACC_AGILE_REVIEW_LIMIT: '2' });
    writeKitTask(w.root, { id: 'T-001', state: 'active', writes: ['src/api/**'] });
    writeKitTask(w.root, { id: 'T-002', state: 'ready', writes: ['src/api/users/**'] });
    writeKitTask(w.root, { id: 'T-003', state: 'ready', writes: ['docs/**'] });
    writeKitTask(w.root, { id: 'T-004', state: 'ready', writes: ['web/**'] });
    const running = await kitCard(w, 1);
    await w.app.services.board.attach(w.projectId, running.id, 'session-x', null);
    const users = await kitCard(w, 2);
    const docs = await kitCard(w, 3);
    const web = await kitCard(w, 4);
    const ids = (await wave(w)).map((c) => c.cardId);
    expect(ids).toEqual([docs.id, web.id]);
    expect(ids).not.toContain(users.id);
    expect((await wave(w, { max: 1 })).map((c) => c.cardId)).toEqual([docs.id]);

    const reviewing = await w.add('Waiting for review');
    await w.call(`/cards/${reviewing.id}/move`, 'POST', { status: 'in_review' });
    expect((await wave(w)).map((c) => c.cardId)).toEqual([docs.id]);
    const other = await w.add('Second review');
    await w.call(`/cards/${other.id}/move`, 'POST', { status: 'in_review' });
    expect(await wave(w)).toEqual([]);

    const tight = world({ ACC_ISOLATION_WORKTREE_LIMIT: '1' });
    writeKitTask(tight.root, { id: 'T-001', state: 'ready', writes: ['a/**'] });
    writeKitTask(tight.root, { id: 'T-002', state: 'ready', writes: ['b/**'] });
    const first = await kitCard(tight, 1);
    await kitCard(tight, 2);
    expect((await wave(tight)).map((c) => c.cardId)).toEqual([first.id]);
  });

  it('AC-21: a card with no declared files is alone in its wave by default, joins others with parallel, and the default follows the setting', async () => {
    const w = world();
    const loose = await w.add('No files named');
    writeKitTask(w.root, { id: 'T-001', state: 'ready', writes: ['src/a.ts'] });
    const declared = await kitCard(w, 1);
    expect((await wave(w)).map((c) => c.cardId)).toEqual([loose.id]);
    expect((await wave(w, { undeclared: 'parallel' })).map((c) => c.cardId)).toEqual([loose.id, declared.id]);

    const open = world({ ACC_WORKFLOW_UNDECLARED_WRITES: 'parallel' });
    const a = await open.add('First loose');
    const b = await open.add('Second loose');
    expect((await wave(open)).map((c) => c.cardId)).toEqual([a.id, b.id]);
    expect((await wave(open, { undeclared: 'alone' })).map((c) => c.cardId)).toEqual([a.id]);
  });
});
