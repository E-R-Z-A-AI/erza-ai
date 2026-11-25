import { describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardDetail, CardStartPlan, ReadyPlan } from '../../contracts/board.ts';
import { boardWorld } from '../support/board.ts';
import { tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';

const plan = (w: ReturnType<typeof boardWorld>, card: BoardCard, body: unknown = {}) => w.call<CardStartPlan & { error?: string; code?: string }>(`/cards/${card.id}/start-plan`, 'POST', body);
const detail = async (w: ReturnType<typeof boardWorld>, card: BoardCard) => (await w.call<BoardCardDetail>(`/cards/${card.id}`)).body;

describe('starting a card that waits for others', () => {
  it('is refused with the names it waits for until the person says anyway, and the override lands in the activity', async () => {
    const w = boardWorld();
    try {
      const first = await w.add('First');
      const second = await w.add('Second', { blockedBy: [first.id] });
      const refused = await plan(w, second);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'waiting', error: expect.stringMatching(/^Waiting for \w+-1\. Start anyway\?$/) });
      expect((await detail(w, second)).activity.some((a) => a.data.anyway)).toBe(false);

      const allowed = await plan(w, second, { anyway: true });
      expect(allowed.status).toBe(200);
      expect((await detail(w, second)).activity.find((a) => a.data.anyway)?.data).toMatchObject({ field: 'start', anyway: true, waitingFor: expect.stringMatching(/-1$/) });

      await w.call(`/cards/${first.id}/done`, 'POST', {});
      const free = await plan(w, second);
      expect(free.status).toBe(200);
      expect((await detail(w, second)).activity.filter((a) => a.data.anyway)).toHaveLength(1);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses a card that is already in progress or done', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Busy');
      await w.call(`/cards/${card.id}/done`, 'POST', {});
      expect((await plan(w, card)).status).toBe(409);
    } finally { await w.close(); }
  }, 90_000);
});

describe('a card branch and where its pull request goes', () => {
  it('names the branch from the prefix, the number and the title, and keeps it on the card', async () => {
    const w = boardWorld({ ACC_BOARD_BRANCH_PREFIX: 'work' });
    try {
      const card = await w.add('Fix the login page');
      const made = (await plan(w, card)).body;
      expect(made).toMatchObject({ branch: expect.stringMatching(/^work\/\w+-1-fix-the-login-page$/), from: null, prBase: null });
      const after = await detail(w, card);
      expect(after.card.links.branch).toBe(made.branch);
      expect(after.prBase).toBeNull();
      expect((await plan(w, card)).body.branch).toBe(made.branch);
    } finally { await w.close(); }
  }, 90_000);

  it('starts a sub-task from its parent branch, gives the parent one, and keeps the parent on the default branch', async () => {
    const w = boardWorld();
    try {
      const parent = await w.add('Whole scope');
      const child = await w.add('Part one', { parentId: parent.id });
      const made = (await plan(w, child)).body;
      const parentBranch = (await detail(w, parent)).card.links.branch;
      expect(parentBranch).toMatch(/^card\/\w+-1-whole-scope$/);
      expect(made).toMatchObject({ branch: expect.stringMatching(/^card\/\w+-2-part-one$/), from: parentBranch, prBase: parentBranch });
      expect((await detail(w, child)).prBase).toBe(parentBranch);
      const top = (await plan(w, parent)).body;
      expect(top).toMatchObject({ branch: parentBranch, from: null, prBase: null });
    } finally { await w.close(); }
  }, 90_000);

  it('replaces a typed branch that is outside the card prefix', async () => {
    const w = boardWorld();
    try {
      const card = await w.add('Typed', { links: { files: [], branch: 'main' } });
      expect((await plan(w, card)).body.branch).toMatch(/^card\//);
    } finally { await w.close(); }
  }, 90_000);
});

describe('Start all ready', () => {
  it('starts at most the configured number, in board order, and says why the rest wait', async () => {
    const w = boardWorld({ ACC_BOARD_START_ALL_MAX: '2' });
    try {
      const a = await w.add('A');
      const b = await w.add('B', { blockedBy: [a.id] });
      const c = await w.add('C');
      const d = await w.add('D');
      const ready = (await w.call<ReadyPlan>('/start-ready')).body;
      expect(ready.max).toBe(2);
      expect(ready.start).toEqual([a.id, c.id]);
      expect(ready.skipped).toEqual([{ id: d.id, reason: 'only 2 start at once' }]);
      expect(ready.start).not.toContain(b.id);
    } finally { await w.close(); }
  }, 90_000);

  it('leaves out a kit-linked card whose writes overlap one in progress, or one picked before it', async () => {
    const folder = tempDir('board-start-kit');
    const w = boardWorld({}, undefined, folder);
    try {
      writeKitTask(folder, { id: 'T-001', state: 'active', title: 'Api work', writes: ['src/api/**'] });
      writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Api users', writes: ['src/api/users/**'] });
      writeKitTask(folder, { id: 'T-003', state: 'ready', title: 'Docs', writes: ['docs/**'] });
      writeKitTask(folder, { id: 'T-004', state: 'ready', title: 'More docs', writes: ['docs/guide.md'] });
      const card = async (n: number) => (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: `S-001/T-00${n}` })).body.card;
      const running = await card(1);
      await w.app.services.board.attach(w.projectId, running.id, 'session-x', null);
      const users = await card(2);
      const docs = await card(3);
      const more = await card(4);
      const ready = (await w.call<ReadyPlan>('/start-ready')).body;
      expect(ready.start).toEqual([docs.id]);
      expect(ready.skipped.map((s) => s.id)).toEqual([users.id, more.id]);
      expect(ready.skipped[0].reason).toMatch(/writes to the same files as \w+-1$/);
      expect(ready.skipped[1].reason).toMatch(/writes to the same files as \w+-3$/);
    } finally { await w.close(); }
  }, 90_000);
});
