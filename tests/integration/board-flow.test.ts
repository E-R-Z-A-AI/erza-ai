import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionRecord } from '../../contracts/api.ts';
import type { BoardCard, BoardCardDetail, BoardListResponse, CardStartPlan, ReadyPlan } from '../../contracts/board.ts';
import { makeApp } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';
import { writeKitTask } from '../support/kit-tasks.ts';
import { scriptedProvider } from '../support/providers.ts';

const roots: string[] = [];
const provider = scriptedProvider('claude', async (ctx) => { roots.push(ctx.root); ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'done' }); });
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8').replaceAll('\r\n', '\n');
const copies = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;

async function world(repo = plainRepo('flow'), env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ISOLATION_DIR: path.join(tempDir('flow-wt'), 'copies'), ...env }, [provider]);
  const projectId = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id;
  const base = `/api/projects/${projectId}/board`;
  const call = <T = Record<string, unknown>>(p: string, method = 'GET', body?: unknown) => app.json<T>(`${base}${p}`, { method, body });
  const add = async (title: string, extra: Record<string, unknown> = {}) => (await call<{ card: BoardCard }>('/cards', 'POST', { title, ...extra })).body.card;
  const detail = async (card: BoardCard) => (await call<BoardCardDetail>(`/cards/${card.id}`)).body;
  const branchOf = async (card: BoardCard) => (await call<CardStartPlan>(`/cards/${card.id}/start-plan`, 'POST', {})).body.branch;
  const start = (cardId: string, extra: Record<string, unknown> = {}) => app.json<{ session: SessionRecord; error?: string }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'work', isolate: true, cardId, ...extra } });
  const settled = async (id: string) => { for (let i = 0; i < 500 && app.sessions.isActive(id); i++) await new Promise((r) => setTimeout(r, 10)); };
  return { app, repo, projectId, call, add, detail, branchOf, start, settled, close: () => app.services.databases.close() };
}

const dirty = (repo: string) => {
  write(path.join(repo, 'README.md'), '# changed\n');
  write(path.join(repo, 'notes/new.md'), 'new\n');
  write(path.join(repo, 'staged.txt'), 'staged\n');
  git(repo, 'add', 'staged.txt');
  write(path.join(repo, '.env'), 'SECRET=1\n');
  fs.rmSync(path.join(repo, 'src/api/server.py'));
};

describe('the server links a started session to its card', () => {
  it('puts the card in progress with the session even if nobody calls back', async () => {
    const w = await world();
    try {
      const card = await w.add('Linked');
      const r = await w.start(card.id, { branch: await w.branchOf(card) });
      expect(r.status).toBe(201);
      await w.settled(r.body.session.id);
      const after = (await w.detail(card)).card;
      expect(after.status).not.toBe('todo');
      expect(after.sessionIds).toEqual([r.body.session.id]);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses a card that is not on the board before any session or copy exists', async () => {
    const w = await world();
    try {
      const r = await w.start('nope');
      expect(r.status).toBe(404);
      expect(w.app.sessions.list()).toEqual([]);
      expect(copies(w.repo)).toBe(1);
    } finally { await w.close(); }
  }, 90_000);
});

describe('uncommitted work and the card copy', () => {
  it('reports how many paths the project folder has not committed, for one card and for Start all ready', async () => {
    const repo = plainRepo('flow-count');
    const w = await world(repo);
    try {
      const card = await w.add('Count');
      expect((await w.call<CardStartPlan>(`/cards/${card.id}/start-plan`, 'POST', {})).body.uncommitted).toBe(0);
      dirty(repo);
      expect((await w.call<CardStartPlan>(`/cards/${card.id}/start-plan`, 'POST', {})).body.uncommitted).toBe(5);
      expect((await w.call<ReadyPlan>('/start-ready')).body).toMatchObject({ start: [card.id], uncommitted: 5 });
    } finally { await w.close(); }
  }, 90_000);

  it('starts without them by default and with them when asked, never carrying secrets', async () => {
    const repo = plainRepo('flow-carry');
    dirty(repo);
    const w = await world(repo);
    try {
      const plain = await w.add('Without');
      expect((await w.start(plain.id, { branch: await w.branchOf(plain) })).status).toBe(201);
      const without = roots.at(-1)!;
      expect(read(without, 'README.md')).toBe('# fixture\n');
      expect(fs.existsSync(path.join(without, 'notes/new.md'))).toBe(false);
      expect(fs.existsSync(path.join(without, 'src/api/server.py'))).toBe(true);

      const carried = await w.add('With');
      expect((await w.start(carried.id, { branch: await w.branchOf(carried), includeUncommitted: true })).status).toBe(201);
      const included = roots.at(-1)!;
      expect(included).not.toBe(without);
      expect(read(included, 'README.md')).toBe('# changed\n');
      expect(read(included, 'notes/new.md')).toBe('new\n');
      expect(read(included, 'staged.txt')).toBe('staged\n');
      expect(fs.existsSync(path.join(included, 'src/api/server.py'))).toBe(false);
      expect(fs.existsSync(path.join(included, '.env'))).toBe(false);
      expect(read(repo, 'README.md')).toBe('# changed\n');
    } finally { await w.close(); }
  }, 90_000);

  it('refuses to start, leaving no copy or branch, when more files are uncommitted than a copy takes over', async () => {
    const repo = plainRepo('flow-many');
    for (let i = 0; i < 3; i++) write(path.join(repo, `extra/f${i}.txt`), 'x');
    const w = await world(repo, { ACC_ISOLATION_CARRY_MAX_FILES: '2' });
    try {
      const r = await w.start('', { branch: 'card/x', includeUncommitted: true, cardId: undefined });
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(/more than a copy takes over/);
      expect(git(repo, 'branch', '--list', 'card/*')).toBe('');
      expect(copies(repo)).toBe(1);
    } finally { await w.close(); }
  }, 90_000);
});

describe('a card linked to a closed kit task', () => {
  it('is not counted in Start all ready, and starts only after the person says anyway', async () => {
    const repo = plainRepo('flow-kit');
    writeKitTask(repo, { id: 'T-001', state: 'cancelled', title: 'Dropped' });
    writeKitTask(repo, { id: 'T-002', state: 'ready', title: 'Live' });
    const w = await world(repo);
    try {
      const make = async (n: number) => (await w.call<{ card: BoardCard }>('/kit/cards', 'POST', { ref: `S-001/T-00${n}` })).body.card;
      const dropped = await make(1);
      const live = await make(2);
      const ready = (await w.call<ReadyPlan>('/start-ready')).body;
      expect(ready.start).toEqual([live.id]);
      expect(ready.skipped).toEqual([{ id: dropped.id, reason: expect.stringMatching(/linked to kit task S-001\/T-001, which is cancelled$/) }]);
      const refused = await w.call<{ code: string; error: string }>(`/cards/${dropped.id}/start-plan`, 'POST', {});
      expect(refused).toMatchObject({ status: 409, body: { code: 'kit-closed', error: expect.stringMatching(/cancelled\. Start anyway\?$/) } });
      expect((await w.call(`/cards/${dropped.id}/start-plan`, 'POST', { anyway: true })).status).toBe(200);
      const cards = (await w.call<BoardListResponse>('/cards')).body.cards;
      expect(cards.find((c) => c.id === dropped.id)?.kitState).toBe('cancelled');
      expect(cards.find((c) => c.id === live.id)?.kitState).toBe('ready');
    } finally { await w.close(); }
  }, 90_000);
});
