import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArtifactChangeResponse, EvidenceResponse, RestoreActionResponse, RestoreChangesResponse, RestorePointsResponse, SessionResponse } from '../../contracts/api.ts';
import { RestorePoints } from '../../server/src/features/restore/index.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { isolatedEnv, makeApp, waitFor } from '../support/app.ts';
import { git, plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

function folder(files: Record<string, string>): string {
  const root = tempDir('restore-project');
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  return root;
}

function hashTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const full = path.join(e.parentPath, e.name);
    out[path.relative(root, full).split(path.sep).join('/')] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
  return out;
}

const write = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The file tool reports the write around it, as a runtime does.
function writeTool(ctx: TurnContext, rel: string, text: string): void {
  ctx.emit({ kind: 'tool', phase: 'call', toolId: `w-${rel}`, name: 'Write', summary: rel, paths: [rel] });
  write(ctx.root, rel, text);
  ctx.emit({ kind: 'tool', phase: 'result', toolId: `w-${rel}`, name: 'Write', summary: rel, paths: [rel] });
}
function shell(ctx: TurnContext, command: string, act: () => void): void {
  ctx.emit({ kind: 'tool', phase: 'call', toolId: `b-${command}`, name: 'Bash', summary: command });
  act();
  ctx.emit({ kind: 'tool', phase: 'result', toolId: `b-${command}`, name: 'Bash', summary: command });
}

const MODES = [{ value: 'default', label: 'Default', note: '' }, { value: 'bypassPermissions', label: 'Bypass permissions', note: '', dangerous: true }];

async function project(root: string, env: Record<string, string> = {}) {
  const turns: ((ctx: TurnContext) => Promise<void>)[] = [];
  const app = makeApp({ ACC_PROVENANCE_TOLERANCE_MS: '50', ...env }, [scriptedProvider('claude', async (ctx) => {
    ctx.emit({ kind: 'init', providerSessionId: 'restore-provider', model: 'scripted' });
    await (turns.shift() ?? (async () => {}))(ctx);
    ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
  }, { modes: MODES })], tempDir('restore-data'));
  const projectId = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
  const ended = (id: string) => waitFor(async () => { const s = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; });
  const start = async (turn: (ctx: TurnContext) => Promise<void>, extra: Record<string, unknown> = {}) => {
    turns.push(turn);
    const res = await app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go', ...extra } });
    expect(res.status).toBe(201);
    return res.body.session.id;
  };
  const base = `/api/projects/${projectId}/restore-points`;
  const points = async () => (await app.json<RestorePointsResponse>(base)).body;
  const changes = async (point: string) => (await app.json<RestoreChangesResponse>(`${base}/${point}`)).body;
  const restore = async (point: string, body: Record<string, unknown>) => app.json<RestoreActionResponse & { error?: string }>(`${base}/${point}/restore`, { method: 'POST', body: { confirm: true, shown: (await changes(point)).shown, ...body } });
  return { app, projectId, start, ended, points, changes, restore, turns };
}

function direct(env: Record<string, string> = {}) {
  const config = loadConfig({ ...isolatedEnv(tempDir('restore-direct')), ...env });
  return { config, restore: new RestorePoints({ config, audit: () => {}, activity: () => [], busy: () => false }) };
}
const turn = (n: number) => ({ id: 'session-1', title: 'A session', turn: n });
const storeRefs = (dataDir: string) => git(path.join(dataDir, 'restore-points', 'objects.git'), 'for-each-ref', '--format=%(refname)', 'refs/erza').split('\n').filter(Boolean);

describe('restore points', () => {
  it('in a folder without git: one point at turn start, the change shown, everything put back, and the going back undone', async () => {
    const root = folder({ 'a.md': 'alpha\r\n', 'c.md': 'gamma\n', 'd.md': 'delta\n', 'sub/keep.txt': 'k\n' });
    const before = hashTree(root);
    const { app, start, ended, points, changes, restore } = await project(root);
    const id = await start(async (ctx) => {
      writeTool(ctx, 'a.md', 'alpha changed\n');
      writeTool(ctx, 'b.md', 'new file\n');
      shell(ctx, 'rm c.md', () => fs.rmSync(path.join(ctx.root, 'c.md')));
      shell(ctx, 'mv d.md e.md', () => fs.renameSync(path.join(ctx.root, 'd.md'), path.join(ctx.root, 'e.md')));
    });
    await ended(id);
    const agentState = hashTree(root);

    const listed = await points();
    expect(listed.points).toHaveLength(1);
    expect(listed.points[0]).toMatchObject({ kind: 'turn', turns: [{ sessionId: id, turn: 1 }], changedSince: 5 });
    const point = listed.points[0].id;

    const seen = await changes(point);
    expect(Object.fromEntries(seen.changes.map((c) => [c.path, [c.kind, c.by?.sessionId ?? null]]))).toEqual({
      'a.md': ['changed', id], 'b.md': ['added', id], 'c.md': ['deleted', null], 'd.md': ['deleted', null], 'e.md': ['added', null],
    });
    expect(seen.changes.find((c) => c.path === 'a.md')?.diff).toContain('+alpha changed');

    const evidence = (await app.json<EvidenceResponse>(`/api/sessions/${id}/evidence`)).body;
    expect(evidence).toMatchObject({ repository: false, diffSource: 'restore-point' });
    expect(Object.fromEntries(evidence.files.map((f) => [f.path, [f.state, f.added, f.removed]]))).toMatchObject({ 'a.md': ['modified', 1, 1], 'b.md': ['untracked', 1, 0] });

    const stale = await restore(point, { include: 'all', count: 4 });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/5 files would change now, not 4/);

    const back = await restore(point, { include: 'all', count: 5 });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ restored: 5, kept: [] });
    expect(hashTree(root)).toEqual(before);

    const undo = await restore(back.body.undo!, { include: 'all', count: 5 });
    expect(undo.status).toBe(200);
    expect(hashTree(root)).toEqual(agentState);
    const rows = app.services.audit.snapshot({ area: 'restore' }).rows;
    expect(rows.map((r) => r.outcome)).toEqual(expect.arrayContaining(['restored', 'refused']));
    expect(JSON.stringify(rows)).not.toMatch(/alpha|gamma|new file/);
  });

  it("keeps the person's own later edits by default and lists them, puts back one file on request, and refuses a path outside the project", async () => {
    const root = folder({ 'a.md': 'a\n', 'mine.md': 'm\n' });
    const { app, projectId, start, ended, points, changes, restore } = await project(root);
    const id = await start(async (ctx) => writeTool(ctx, 'a.md', 'agent\n'));
    await ended(id);
    await sleep(300);
    write(root, 'mine.md', 'my edit\n');
    write(root, 'notes.md', 'my notes\n');
    const point = (await points()).points[0].id;

    const seen = await changes(point);
    expect(Object.fromEntries(seen.changes.map((c) => [c.path, c.by?.sessionId ?? null]))).toEqual({ 'a.md': id, 'mine.md': null, 'notes.md': null });
    expect(seen.changes.find((c) => c.path === 'mine.md')?.note).toMatch(/your own change/);

    const outside = await restore(point, { include: 'all', count: 1, path: '../outside.txt' });
    expect(outside.status).toBe(400);

    const agentOnly = await restore(point, { include: 'agent', count: 1 });
    expect(agentOnly.status).toBe(200);
    expect(agentOnly.body.kept.sort()).toEqual(['mine.md', 'notes.md']);
    expect([read(root, 'a.md'), read(root, 'mine.md'), read(root, 'notes.md')]).toEqual(['a\n', 'my edit\n', 'my notes\n']);

    const one = await restore(point, { include: 'all', count: 1, path: 'mine.md' });
    expect(one.status).toBe(200);
    expect([read(root, 'mine.md'), read(root, 'notes.md')]).toEqual(['m\n', 'my notes\n']);
    expect((await points()).points.map((p) => p.kind)).toEqual(['before-restore', 'before-restore', 'turn']);

    const dataDir = app.config.dataDir;
    expect(storeRefs(dataDir)).toHaveLength(3);
    expect((await app.request(`/api/projects/${projectId}`, { method: 'DELETE' })).status).toBeLessThan(300);
    await waitFor(async () => storeRefs(dataDir).length === 0, 10_000);
  });

  it('puts one file back when confirmed with that file\'s own change, and refuses a confirmation of something else', async () => {
    const root = folder({ 'a.md': 'a\n', 'b.md': 'b\n' });
    const { app, projectId, start, ended, points, restore } = await project(root);
    await ended(await start(async (ctx) => { writeTool(ctx, 'a.md', 'agent a\n'); writeTool(ctx, 'b.md', 'agent b\n'); }));
    const point = (await points()).points[0].id;
    const seen = (await app.json<ArtifactChangeResponse>(`/api/projects/${projectId}/artifact/change?path=a.md&point=${point}`)).body;
    expect(seen).toMatchObject({ change: 'changed', shown: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const other = (await app.json<ArtifactChangeResponse>(`/api/projects/${projectId}/artifact/change?path=b.md&point=${point}`)).body.shown;
    expect((await restore(point, { include: 'all', count: 1, path: 'a.md', shown: other })).status).toBe(409);
    expect(read(root, 'a.md')).toBe('agent a\n');
    expect((await restore(point, { include: 'all', count: 1, path: 'a.md', shown: seen.shown })).status).toBe(200);
    expect([read(root, 'a.md'), read(root, 'b.md')]).toEqual(['a\n', 'agent b\n']);
  });

  it('takes a point in bypass mode at turn start, refuses going back while the session runs, and refuses it over phone access', async () => {
    const root = folder({ 'a.md': 'a\n' });
    const host = 'mybox.tail1234.ts.net';
    const { app, start, ended, points, restore } = await project(root, { ACC_REMOTE_HOSTS: host, ACC_REMOTE_USERS: 'alice@example.com' });
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const id = await start(async (ctx) => { writeTool(ctx, 'a.md', 'bypassed\n'); await gate; }, { mode: 'bypassPermissions', confirmDangerous: true });
    const point = await waitFor(async () => (await points()).points[0]);
    expect(point.turns[0]).toMatchObject({ sessionId: id, turn: 1 });
    await waitFor(async () => read(root, 'a.md') === 'bypassed\n');
    const busy = await restore(point.id, { include: 'all', count: 1 });
    expect(busy.status).toBe(409);
    expect(busy.body.error).toMatch(/session is running/);
    release();
    await ended(id);
    const phone = await app.request(`/api/projects/${(await app.json<{ projects: { id: string }[] }>('/api/projects')).body.projects[0].id}/restore-points/${point.id}/restore`, {
      method: 'POST', body: { include: 'all', confirm: true, count: 1 }, headers: { host, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' },
    });
    expect(phone.status).toBe(403);
    expect(read(root, 'a.md')).toBe('bypassed\n');
  });

  it("never reads or writes a git project's own .git", async () => {
    const root = plainRepo('restore-git');
    dirs.push(root);
    write(root, 'uncommitted.txt', 'not committed\n');
    const dotGit = () => hashTree(path.join(root, '.git'));
    const before = dotGit();
    const { restore } = direct();
    const project = { id: 'git-project', path: root };
    await restore.take(project, { ...turn(1), root });
    write(root, 'src/app/main.py', 'print("changed")\n');
    fs.rmSync(path.join(root, 'README.md'));
    const point = (await restore.list(project)).points[0];
    expect(point.changedSince).toBe(2);
    await restore.restore(project, point.id, { include: 'all', confirm: true, count: 2, shown: (await restore.changes(project, point.id)).shown });
    expect(read(root, 'README.md')).toBe('# fixture\n');
    expect(dotGit()).toEqual(before);
  });

  it('never overwrites a file it cannot see now, and its undo holds that file, so undoing keeps it', async () => {
    const root = folder({ 'src/a.txt': 'v1 original\n', 'keep.txt': 'k\n' });
    const { restore } = direct();
    const project = { id: 'hidden-now', path: root };
    await restore.take(project, { ...turn(1), root });
    const point = (await restore.list(project)).points[0].id;
    write(root, '.gitignore', 'src/\n');
    write(root, 'tool/x.txt', 'x\n');
    git(path.join(root, 'tool'), 'init', '-q');
    write(root, 'src/a.txt', 'v2 latest work\n');
    const seen = await restore.changes(project, point);
    expect(seen.changes.map((c) => `${c.kind} ${c.path}`)).toEqual(['added .gitignore', 'deleted src/a.txt']);
    const failed = await restore.restore(project, point, { include: 'all', confirm: true, count: 2, shown: seen.shown }).catch((e: Error) => e);
    expect((failed as Error).message).toMatch(/src\/a\.txt/);
    expect(read(root, 'src/a.txt')).toBe('v2 latest work\n');
    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false);

    const undo = (await restore.list(project)).points[0];
    expect(undo.kind).toBe('before-restore');
    const back = await restore.changes(project, undo.id);
    await restore.restore(project, undo.id, { include: 'all', confirm: true, count: back.changes.length, shown: back.shown });
    expect([read(root, 'src/a.txt'), read(root, '.gitignore')]).toEqual(['v2 latest work\n', 'src/\n']);
  });

  it('leaves a file that became a folder as it is, with everything in it', async () => {
    const root = folder({ 'a.txt': 'a original\n', 'b.txt': 'b original\n' });
    const { restore } = direct();
    const project = { id: 'now-a-folder', path: root };
    await restore.take(project, { ...turn(1), root });
    const point = (await restore.list(project)).points[0].id;
    write(root, 'a.txt', 'a edited\n');
    fs.rmSync(path.join(root, 'b.txt'));
    write(root, 'b.txt/inner.txt', 'inner\n');
    write(root, '.gitignore', 'secret.env\n');
    write(root, 'b.txt/secret.env', 'in no snapshot\n');
    const seen = await restore.changes(project, point);
    const failed = await restore.restore(project, point, { include: 'all', confirm: true, count: seen.changes.length, shown: seen.shown }).catch((e: Error) => e);
    expect((failed as Error).message).toMatch(/b\.txt/);
    expect([read(root, 'a.txt'), read(root, 'b.txt/inner.txt'), read(root, 'b.txt/secret.env')]).toEqual(['a original\n', 'inner\n', 'in no snapshot\n']);
  });

  it('refuses when the files differ from the ones shown, even at the same count, and when the comparison was cut short', async () => {
    const root = folder({ 'a.txt': '1\n', 'b.txt': '1\n' });
    const { restore } = direct();
    const project = { id: 'shown', path: root };
    await restore.take(project, { ...turn(1), root });
    const point = (await restore.list(project)).points[0].id;
    write(root, 'a.txt', '2\n');
    const seen = await restore.changes(project, point);
    write(root, 'a.txt', '1\n');
    write(root, 'b.txt', '2\n');
    await expect(restore.restore(project, point, { include: 'all', confirm: true, count: 1, shown: seen.shown })).rejects.toThrow(/changed since you looked/);
    expect(read(root, 'b.txt')).toBe('2\n');

    const many: Record<string, string> = {};
    for (let i = 0; i < 50; i++) many[`file-with-a-long-enough-name-${String(i).padStart(4, '0')}.txt`] = 'x\n';
    const wide = folder(many);
    const cut = direct({ ACC_RESTORE_GIT_OUTPUT_CHARS: '1950' });
    const big = { id: 'cut', path: wide };
    await cut.restore.take(big, { ...turn(1), root: wide });
    const first = (await cut.restore.list(big)).points[0].id;
    for (const rel of Object.keys(many)) fs.rmSync(path.join(wide, rel));
    await expect(cut.restore.changes(big, first)).rejects.toThrow(/too many/);
  });

  it('never prunes a point when the store could not be collected', async () => {
    const root = folder({ 'a.txt': '0\n' });
    const { restore } = direct({ ACC_RESTORE_STORE_BYTES: '1' });
    (restore as unknown as { gc: () => Promise<boolean> }).gc = async () => false;
    const project = { id: 'gc-fails', path: root };
    for (let n = 1; n <= 3; n++) { write(root, 'a.txt', `${n}\n`); await restore.take(project, { ...turn(n), root }); }
    expect((await restore.list(project)).points).toHaveLength(3);
  });

  it(".gitignore, the skipped folders and nested repositories stay out, and a folder over a limit is skipped with the reason", async () => {
    const root = folder({ '.gitignore': '*.log\n', 'a.txt': 'a\n', 'a.log': 'log\n', 'node_modules/x.js': 'x\n', 'nested/n.txt': 'n\n' });
    git(path.join(root, 'nested'), 'init', '-q');
    const { restore } = direct();
    const project = { id: 'ignored', path: root };
    await restore.take(project, { ...turn(1), root });
    for (const rel of ['a.txt', 'a.log', 'node_modules/x.js', 'nested/n.txt']) write(root, rel, 'changed\n');
    const point = (await restore.list(project)).points[0];
    const seen = await restore.changes(project, point.id);
    expect(seen.changes.map((c) => c.path)).toEqual(['a.txt']);
    await restore.restore(project, point.id, { include: 'all', confirm: true, count: 1, shown: seen.shown });
    expect(['a.txt', 'a.log', 'node_modules/x.js', 'nested/n.txt'].map((rel) => read(root, rel))).toEqual(['a\n', 'changed\n', 'changed\n', 'changed\n']);

    const few = direct({ ACC_RESTORE_MAX_FILES: '1' });
    await few.restore.take(project, { ...turn(1), root });
    expect(await few.restore.list(project)).toMatchObject({ points: [], skipped: { reason: expect.stringMatching(/more than 1 files/) } });
    const small = direct({ ACC_RESTORE_MAX_FILE_BYTES: '4' });
    await small.restore.take(project, { ...turn(1), root });
    expect((await small.restore.list(project)).skipped?.reason).toMatch(/single-file limit/);
    const home = { id: 'home', path: os.homedir() };
    await small.restore.take(home, { ...turn(1), root: home.path });
    expect((await small.restore.list(home)).skipped?.reason).toMatch(/home folder/);
  });

  it('keeps the newest points per project, the oldest going first, through a gc', async () => {
    const root = folder({ 'a.txt': '0\n' });
    const { config, restore } = direct({ ACC_RESTORE_KEEP: '2', ACC_RESTORE_GC_EVERY: '1' });
    const project = { id: 'pruned', path: root };
    for (let n = 1; n <= 3; n++) { write(root, 'a.txt', `${n}\n`); await restore.take(project, { ...turn(n), root }); }
    await restore.take(project, { ...turn(4), root });
    const listed = (await restore.list(project)).points;
    expect(listed.map((p) => p.turns.map((t) => t.turn))).toEqual([[3, 4], [2]]);
    expect(storeRefs(config.dataDir)).toHaveLength(2);
  });

  it('times a snapshot and a comparison of a few thousand files', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 3000; i++) files[`notes/${i % 30}/note-${i}.md`] = `# Note ${i}\n${'text '.repeat(40)}\n`;
    const root = folder(files);
    const { restore } = direct();
    const project = { id: 'timed', path: root };
    let t = performance.now();
    await restore.take(project, { ...turn(1), root });
    const first = performance.now() - t;
    for (let i = 0; i < 20; i++) write(root, `notes/${i % 30}/note-${i}.md`, `# Changed ${i}\n`);
    t = performance.now();
    await restore.take(project, { ...turn(2), root });
    const next = performance.now() - t;
    const point = (await restore.list(project)).points[1];
    t = performance.now();
    const seen = await restore.changes(project, point.id);
    const compare = performance.now() - t;
    expect(seen.changes).toHaveLength(20);
    console.log(`restore points on 3000 files: first snapshot ${first.toFixed(0)} ms, next snapshot ${next.toFixed(0)} ms, comparison ${compare.toFixed(0)} ms`);
  }, 120_000);
});

