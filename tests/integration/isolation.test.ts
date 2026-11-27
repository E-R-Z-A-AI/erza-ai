import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IsolationActionResponse, IsolationResponse, OrphansResponse, Project, SessionRecord } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

type Work = (root: string) => void;
const script = { work: (() => {}) as Work, roots: [] as string[] };

const provider = scriptedProvider('claude', async (ctx: TurnContext) => {
  script.roots.push(ctx.root);
  script.work(ctx.root);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'done' });
});

interface Ctx { app: TestApp; repo: string; projectId: string; worktrees: string }

async function setup(env: Record<string, string> = {}, repo = plainRepo('iso')): Promise<Ctx> {
  const worktrees = env.ACC_ISOLATION_DIR ?? path.join(tempDir('iso-wt'), 'copies');
  const app = makeApp({ ACC_ISOLATION_DIR: worktrees, ...env }, [provider]);
  const r = await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: repo } });
  expect(r.status).toBe(201);
  script.work = () => {};
  script.roots = [];
  return { app, repo, projectId: r.body.project.id, worktrees };
}

const start = (c: Ctx, prompt = 'Fix the login bug', extra: Record<string, unknown> = {}) =>
  c.app.json<{ session: SessionRecord; error?: string }>('/api/sessions', { method: 'POST', body: { projectId: c.projectId, provider: 'claude', prompt, isolate: true, ...extra } });

async function done(c: Ctx, id: string): Promise<SessionRecord> {
  for (let i = 0; i < 500 && c.app.sessions.isActive(id); i++) await new Promise((r) => setTimeout(r, 10));
  expect(c.app.sessions.isActive(id)).toBe(false);
  return c.app.sessions.get(id)!;
}

async function isolated(c: Ctx, work: Work, prompt?: string): Promise<{ id: string; view: IsolationResponse }> {
  script.work = work;
  const r = await start(c, prompt);
  expect(r.status).toBe(201);
  expect((await done(c, r.body.session.id)).status).toBe('completed');
  return { id: r.body.session.id, view: (await c.app.json<IsolationResponse>(`/api/isolation/sessions/${r.body.session.id}`)).body };
}

const write = (file: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const head = (repo: string) => git(repo, 'rev-parse', 'HEAD').trim();
const branchOf = (repo: string) => git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
const branches = (repo: string) => git(repo, 'branch', '--list', 'erza/*', '--format=%(refname:short)').split('\n').filter(Boolean);
const worktreeCount = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
const action = (c: Ctx, id: string, what: string, body: unknown = {}) => c.app.json<IsolationActionResponse & { error?: string }>(`/api/isolation/sessions/${id}/${what}`, { method: 'POST', body });

describe('refusals', () => {
  it('refuses a folder that is not a repository, a repository without a commit, and an isolation folder inside the project', async () => {
    const general = await setup();
    const notes = (await general.app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Notes' } })).body.project;
    const plain = await general.app.json<{ error: string }>('/api/sessions', { method: 'POST', body: { projectId: notes.id, provider: 'claude', prompt: 'x', isolate: true } });
    expect(plain.status).toBe(409);
    expect(plain.body.error).toMatch(/not a git repository/);

    const empty = tempDir('iso-empty');
    git(empty, 'init', '-q');
    const fresh = await setup({}, empty);
    const none = await start(fresh);
    expect(none.status).toBe(409);
    expect(none.body.error).toMatch(/no commit yet/);

    const repo = plainRepo('iso-inside');
    const inside = await setup({ ACC_ISOLATION_DIR: path.join(repo, '.copies') }, repo);
    const refused = await start(inside);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/inside the project/);
    expect(fs.existsSync(path.join(repo, '.copies'))).toBe(false);
    for (const c of [general, fresh, inside]) expect(c.app.sessions.list()).toEqual([]);
  });

  it('refuses an isolation folder inside another registered project', async () => {
    const other = plainRepo('iso-other');
    const c = await setup({ ACC_ISOLATION_DIR: path.join(other, 'copies') });
    expect((await c.app.json('/api/projects', { method: 'POST', body: { path: other } })).status).toBe(201);
    const refused = await start(c);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/inside the registered project/);
    expect(fs.existsSync(path.join(other, 'copies'))).toBe(false);
  });

  it('refuses a copy beyond the limit', async () => {
    const c = await setup({ ACC_ISOLATION_WORKTREE_LIMIT: '1' });
    await isolated(c, (root) => write(path.join(root, 'work.txt'), 'unsaved'));
    const over = await start(c);
    expect(over.status).toBe(409);
    expect(over.body.error).toMatch(/limit is 1/);
    expect(worktreeCount(c.repo)).toBe(2);
  });

  it('holds the limit when several copies are asked for at once', async () => {
    const c = await setup({ ACC_ISOLATION_WORKTREE_LIMIT: '1' });
    script.work = (root) => write(path.join(root, 'work.txt'), 'unsaved');
    const all = await Promise.all([start(c), start(c), start(c)]);
    expect(all.filter((r) => r.status === 409)).toHaveLength(2);
    expect(worktreeCount(c.repo)).toBe(2);
  });
});

describe('the copy', () => {
  it('runs the session in its own worktree on its own branch, and leaves the main checkout alone', async () => {
    const c = await setup();
    const before = head(c.repo);
    const { id, view } = await isolated(c, (root) => write(path.join(root, 'src/app/main.py'), 'print("copy")\n'));
    const w = view.worktree!;
    expect(w).toMatchObject({ sessionId: id, projectId: c.projectId, base: before, baseBranch: branchOf(c.repo), state: 'active', uncommittedAtStart: 0 });
    expect(w.branch).toBe(`erza/${id.slice(0, 8)}-fix-the-login-bug`);
    expect(path.dirname(w.path)).toBe(path.resolve(c.worktrees));
    expect(path.basename(w.path)).toBe(`${path.basename(c.repo).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}-${id.slice(0, 8)}`);
    expect(script.roots).toEqual([w.path]);
    expect(c.app.sessions.get(id)!.root).toBe(w.path);
    expect(fs.readFileSync(path.join(w.path, 'src/app/main.py'), 'utf8')).toBe('print("copy")\n');
    expect(fs.readFileSync(path.join(c.repo, 'src/app/main.py'), 'utf8')).toBe('print(1)\n');
    expect(git(c.repo, 'status', '--porcelain')).toBe('');
    expect(head(c.repo)).toBe(before);
  });

  it('names the branch from the Latin part of the prompt only', async () => {
    const c = await setup();
    const arabic = (await isolated(c, () => {}, 'إصلاح خطأ تسجيل الدخول')).view.worktree!;
    expect(arabic.branch).toBe(`erza/${arabic.sessionId.slice(0, 8)}`);
    const mixed = (await isolated(c, () => {}, 'إصلاح Bug #42 — urgent!')).view.worktree!;
    expect(mixed.branch).toBe(`erza/${mixed.sessionId.slice(0, 8)}-bug-42-urgent`);
    const long = (await isolated(c, () => {}, 'a'.repeat(100))).view.worktree!;
    expect(long.branch).toBe(`erza/${long.sessionId.slice(0, 8)}-${'a'.repeat(c.app.config.isolationSlugChars)}`);
  });

  it('starts a project registered below the repository root in the same folder of the copy', async () => {
    const repo = plainRepo('iso-sub');
    const c = await setup({}, path.join(repo, 'src'));
    const { view } = await isolated(c, () => {});
    expect(view.worktree!.repo).toBe(path.resolve(repo));
    expect(script.roots).toEqual([path.join(view.worktree!.path, 'src')]);
  });

  it('releases the copy and its branch when the session does not start', async () => {
    const c = await setup();
    const refused = await start(c, 'Fix it', { mode: 'no-such-mode' });
    expect(refused.status).toBe(400);
    expect(c.app.sessions.list()).toEqual([]);
    expect(worktreeCount(c.repo)).toBe(1);
    expect(branches(c.repo)).toEqual([]);
    expect(fs.readdirSync(c.worktrees)).toEqual([]);
    expect((await c.app.json<OrphansResponse>('/api/isolation/orphans')).body.orphans).toEqual([]);
  });
});

describe('review', () => {
  it('lists modified, staged binary and untracked files, and cuts a long diff', async () => {
    const c = await setup({ ACC_ISOLATION_FILE_DIFF_CHARS: '400' });
    const { view } = await isolated(c, (root) => {
      write(path.join(root, 'README.md'), '# fixture\nchanged\n');
      write(path.join(root, 'src/api/server.py'), Array.from({ length: 80 }, (_, i) => `print(${i})`).join('\n'));
      write(path.join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x01, 0x02, 0x00]));
      git(root, 'add', 'logo.png');
      write(path.join(root, 'notes/todo.md'), 'one\ntwo\n');
      write(path.join(root, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02]));
    });
    const review = view.review!;
    expect(review.target).toEqual({ branch: branchOf(c.repo), problem: null });
    const byPath = Object.fromEntries(review.files.map((f) => [f.path, f]));
    expect(byPath['README.md']).toMatchObject({ added: 1, removed: 0, untracked: false, truncated: false, diff: expect.stringContaining('+changed') });
    expect(byPath['logo.png']).toMatchObject({ added: null, removed: null, untracked: false, diff: null });
    expect(byPath['src/api/server.py']).toMatchObject({ added: 79, removed: 0, truncated: true });
    expect(byPath['src/api/server.py'].diff!.length).toBe(400);
    expect(byPath['notes/todo.md']).toMatchObject({ added: 2, removed: 0, untracked: true, truncated: false, diff: '--- /dev/null\n+++ b/notes/todo.md\n@@ -0,0 +1,2 @@\n+one\n+two' });
    expect(byPath['blob.bin']).toMatchObject({ added: null, untracked: true, diff: null });
    expect(review.uncommitted).toBe(5);
    expect(review.truncated).toBe(false);
  });

  it('marks the whole review truncated when the diff budget runs out', async () => {
    const c = await setup({ ACC_ISOLATION_DIFF_CHARS: '200' });
    const { view } = await isolated(c, (root) => {
      write(path.join(root, 'README.md'), 'x'.repeat(1000));
      write(path.join(root, 'later.md'), 'never shown\n');
    });
    expect(view.review!.truncated).toBe(true);
    expect(view.review!.files.find((f) => f.path === 'later.md')).toMatchObject({ untracked: true, diff: null, truncated: true });
  });
});

describe('merge', () => {
  it('fast-forwards the main checkout, committing what was left uncommitted, then removes the copy and branch', async () => {
    const c = await setup();
    const { id, view } = await isolated(c, (root) => write(path.join(root, 'feature.txt'), 'new\n'));
    const r = await action(c, id, 'merge');
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/fast-forward/);
    expect(r.body.message).toMatch(/after committing the uncommitted changes/);
    expect(r.body.worktree.state).toBe('merged');
    expect(git(c.repo, 'show', 'HEAD:feature.txt')).toBe('new\n');
    expect(git(c.repo, 'log', '-1', '--format=%s').trim()).toBe('ERZA session: Fix the login bug');
    expect(git(c.repo, 'status', '--porcelain')).toBe('');
    expect(fs.existsSync(view.worktree!.path)).toBe(false);
    expect(branches(c.repo)).toEqual([]);
    expect((await action(c, id, 'merge')).status).toBe(409);
  });

  it('makes a merge commit when the main checkout moved on without a conflict', async () => {
    const c = await setup();
    const { id } = await isolated(c, (root) => write(path.join(root, 'feature.txt'), 'new\n'));
    write(path.join(c.repo, 'other.txt'), 'main moved\n');
    git(c.repo, 'add', '-A');
    git(c.repo, 'commit', '-qm', 'main moved');
    const r = await action(c, id, 'merge');
    expect(r.status).toBe(200);
    expect(r.body.message).toMatch(/merge commit/);
    expect(git(c.repo, 'log', '-1', '--format=%p').trim().split(' ')).toHaveLength(2);
    expect(fs.existsSync(path.join(c.repo, 'feature.txt'))).toBe(true);
    expect(fs.existsSync(path.join(c.repo, 'other.txt'))).toBe(true);
  });

  it('refuses a merge that would conflict and leaves both sides as they were', async () => {
    const c = await setup();
    const { id, view } = await isolated(c, (root) => write(path.join(root, 'README.md'), '# from the copy\n'));
    write(path.join(c.repo, 'README.md'), '# from main\n');
    git(c.repo, 'commit', '-qam', 'main edit');
    const before = head(c.repo);
    const r = await action(c, id, 'merge');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/would conflict in README\.md/);
    expect(head(c.repo)).toBe(before);
    expect(git(c.repo, 'status', '--porcelain')).toBe('');
    expect(fs.existsSync(path.join(c.repo, '.git', 'MERGE_HEAD'))).toBe(false);
    expect((await c.app.json<IsolationResponse>(`/api/isolation/sessions/${id}`)).body.worktree!.state).toBe('active');
    expect(fs.existsSync(view.worktree!.path)).toBe(true);
  });

  it('refuses while the main checkout has uncommitted changes', async () => {
    const c = await setup();
    const { id } = await isolated(c, (root) => write(path.join(root, 'feature.txt'), 'new\n'));
    write(path.join(c.repo, 'README.md'), '# work in progress\n');
    const before = head(c.repo);
    expect((await c.app.json<IsolationResponse>(`/api/isolation/sessions/${id}`)).body.review!.target.problem).toMatch(/uncommitted changes/);
    const r = await action(c, id, 'merge');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/uncommitted changes/);
    expect(head(c.repo)).toBe(before);
    expect(fs.readFileSync(path.join(c.repo, 'README.md'), 'utf8')).toBe('# work in progress\n');
  });
});

describe('keep and discard', () => {
  it('keeps the branch with the uncommitted changes committed, and removes the copy', async () => {
    const c = await setup();
    const { id, view } = await isolated(c, (root) => write(path.join(root, 'kept.txt'), 'keep me\n'));
    const r = await action(c, id, 'keep');
    expect(r.status).toBe(200);
    expect(r.body.worktree.state).toBe('kept');
    const branch = view.worktree!.branch;
    expect(branches(c.repo)).toEqual([branch]);
    expect(git(c.repo, 'show', `${branch}:kept.txt`)).toBe('keep me\n');
    expect(fs.existsSync(view.worktree!.path)).toBe(false);
    expect(fs.existsSync(path.join(c.repo, 'kept.txt'))).toBe(false);

    // The copy is gone; evidence is read from the project instead.
    const evidence = await c.app.json<{ sessionId: string; repository: boolean }>(`/api/sessions/${id}/evidence`);
    expect(evidence.status).toBe(200);
    expect(evidence.body).toMatchObject({ sessionId: id, repository: true });
  });

  it('discards the copy and its branch, uncommitted changes included, only when confirmed', async () => {
    const c = await setup();
    const before = head(c.repo);
    const { id, view } = await isolated(c, (root) => write(path.join(root, 'README.md'), '# thrown away\n'));
    expect((await action(c, id, 'discard', {})).status).toBe(400);
    expect(fs.existsSync(view.worktree!.path)).toBe(true);
    const r = await action(c, id, 'discard', { confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.worktree.state).toBe('discarded');
    expect(branches(c.repo)).toEqual([]);
    expect(fs.existsSync(view.worktree!.path)).toBe(false);
    expect(head(c.repo)).toBe(before);
    expect(fs.readFileSync(path.join(c.repo, 'README.md'), 'utf8')).toBe('# fixture\n');
  });
});

describe('orphans', () => {
  it('lists copies nothing will clean up, and removing one keeps its branch', async () => {
    const c = await setup();
    const { view } = await isolated(c, (root) => write(path.join(root, 'half.txt'), 'unfinished\n'));
    const w = view.worktree!;
    git(c.repo, '-C', w.path, 'add', '-A');
    git(w.path, 'commit', '-qm', 'work in the copy');
    const stray = path.join(c.worktrees, 'stray');
    git(c.repo, 'worktree', 'add', '-q', '-b', 'stray', stray);

    const listed = (await c.app.json<OrphansResponse>('/api/isolation/orphans')).body.orphans;
    expect(listed).toEqual([{ path: path.resolve(stray), repo: path.resolve(c.repo), branch: 'stray', reason: expect.stringMatching(/no session record knows it/), sessionId: null }]);

    expect((await c.app.json(`/api/projects/${c.projectId}`, { method: 'DELETE' })).status).toBe(200);
    const orphans = (await c.app.json<OrphansResponse>('/api/isolation/orphans')).body.orphans;
    expect(orphans).toEqual([expect.objectContaining({ path: w.path, branch: w.branch, sessionId: w.sessionId, reason: 'its project was removed from ERZA' })]);

    const removed = await c.app.json<{ message: string }>('/api/isolation/orphans/remove', { method: 'POST', body: { path: w.path } });
    expect(removed.status).toBe(200);
    expect(removed.body.message).toBe(`The copy was removed; the branch ${w.branch} was kept.`);
    expect(fs.existsSync(w.path)).toBe(false);
    expect(git(c.repo, 'show', `${w.branch}:half.txt`)).toBe('unfinished\n');
    expect((await c.app.json<OrphansResponse>('/api/isolation/orphans')).body.orphans).toEqual([]);
    expect((await c.app.json('/api/isolation/orphans/remove', { method: 'POST', body: { path: c.repo } })).status).toBe(404);
  });
});

describe('copies made before the folder moved out of the data folder', () => {
  it('still lists one in the old worktrees folder that no record knows', async () => {
    const repo = plainRepo('iso-legacy');
    const dataDir = tempDir('iso-legacy-data');
    const app = makeApp({}, [provider], dataDir);
    expect((await app.json('/api/projects', { method: 'POST', body: { path: repo } })).status).toBe(201);
    const old = path.join(dataDir, 'worktrees', 'old-copy');
    git(repo, 'worktree', 'add', '-q', '-b', 'old-copy', old);
    expect((await app.json<OrphansResponse>('/api/isolation/orphans')).body.orphans).toEqual([expect.objectContaining({ path: path.resolve(old), branch: 'old-copy', sessionId: null })]);
  });
});

describe('the main checkout and the remote', () => {
  it('never pushes, and never resets the main checkout', async () => {
    const c = await setup();
    const remote = tempDir('iso-remote');
    git(remote, 'init', '-q', '--bare');
    git(c.repo, 'remote', 'add', 'origin', remote);
    git(c.repo, 'push', '-q', 'origin', `HEAD:refs/heads/${branchOf(c.repo)}`);
    const remoteRefs = git(remote, 'for-each-ref');

    const merged = await isolated(c, (root) => write(path.join(root, 'a.txt'), 'a\n'));
    await action(c, merged.id, 'merge');
    const kept = await isolated(c, (root) => write(path.join(root, 'b.txt'), 'b\n'));
    await action(c, kept.id, 'keep');
    const discarded = await isolated(c, (root) => write(path.join(root, 'c.txt'), 'c\n'));
    await action(c, discarded.id, 'discard', { confirm: true });

    expect(git(remote, 'for-each-ref')).toBe(remoteRefs);
    expect(git(c.repo, 'reflog', '--format=%gs')).not.toMatch(/reset|checkout: moving/);
  });
});

describe('a board card branch', () => {
  it('starts the copy on the card branch, created from the parent branch, which is made from HEAD when it does not exist yet', async () => {
    const c = await setup();
    const r = await start(c, 'Part one', { branch: 'card/ORDE-2-part-one', from: 'card/ORDE-1-whole' });
    expect(r.status).toBe(201);
    await done(c, r.body.session.id);
    const w = (await c.app.json<IsolationResponse>(`/api/isolation/sessions/${r.body.session.id}`)).body.worktree!;
    expect(w).toMatchObject({ branch: 'card/ORDE-2-part-one', baseBranch: 'card/ORDE-1-whole', base: head(c.repo) });
    expect(git(c.repo, 'branch', '--list', 'card/*', '--format=%(refname:short)').split('\n').filter(Boolean).sort()).toEqual(['card/ORDE-1-whole', 'card/ORDE-2-part-one']);
    expect(branchOf(c.repo)).not.toMatch(/^card\//);
  });

  it('reuses a card branch that already exists and refuses names outside the card prefix', async () => {
    const c = await setup();
    git(c.repo, 'branch', 'card/ORDE-3-again');
    const again = await start(c, 'Retry', { branch: 'card/ORDE-3-again' });
    expect(again.status).toBe(201);
    await done(c, again.body.session.id);
    for (const bad of [{ branch: 'main' }, { branch: 'card/ok', from: 'main' }, { branch: 'card/bad name' }, { branch: 'card/..x' }]) {
      const r = await start(c, 'x', bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await start(c, 'x', { from: 'card/a' })).status).toBe(400);
    expect(worktreeCount(c.repo)).toBe(2);
  });
});
