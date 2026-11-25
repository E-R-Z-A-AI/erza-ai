import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { git, harnessRepo, plainRepo, removeTree, richRepo, setScopes, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';

type Op = { id: string; op: string; status: string; message: string; exitCode: number | null; stdout: string; stderr: string; durationMs: number | null };
const created: string[] = [];
const track = (dir: string) => { created.push(dir); return dir; };
afterAll(() => { for (const dir of created) removeTree(dir); });

async function register(app: TestApp, folder: string): Promise<string> {
  const r = await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder } });
  expect(r.status).toBe(201);
  return r.body.project.id;
}

async function runOp(app: TestApp, id: string, op: string, confirm?: boolean): Promise<Op> {
  const started = await app.json<{ operation: Op }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op, confirm } });
  expect([200, 202]).toContain(started.status);
  return waitFor(async () => {
    const r = await app.json<{ operation: Op }>(`/api/operations/${started.body.operation.id}`);
    return r.body.operation.status !== 'running' && r.body.operation;
  });
}

describe('access control on the HTTP surface', () => {
  const app = makeApp();
  it('refuses a missing or wrong token, a foreign host, a foreign origin and cross-site requests', async () => {
    expect((await app.request('/api/projects', { token: null })).status).toBe(401);
    expect((await app.request('/api/projects', { token: 'wrong' })).status).toBe(401);
    expect((await app.request('/api/projects', { token: app.token, headers: { host: 'evil.example:4599' } })).status).toBe(403);
    expect((await app.request('/api/projects', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await app.request('/api/projects', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await app.request('/api/projects', { headers: { origin: 'http://127.0.0.1:4599' } })).status).toBe(200);
  });
  it('rejects malformed bodies and unknown routes cleanly', async () => {
    expect((await app.request('/api/projects', { method: 'POST', body: '{not json' })).status).toBe(400);
    expect((await app.request('/api/projects', { method: 'POST', body: '[1,2]' })).status).toBe(400);
    expect((await app.request('/api/nope')).status).toBe(404);
  });
  it('never echoes the environment', async () => {
    const health = await (await app.request('/api/health')).text();
    expect(health).not.toContain(process.env.PATH ?? '__none__');
  });
});

describe('project registration', () => {
  const app = makeApp();
  it('accepts only existing absolute folders and keeps registrations idempotent', async () => {
    const folder = track(plainRepo());
    for (const bad of ['relative/x', path.join(folder, 'missing'), path.join(folder, 'README.md'), '']) {
      expect((await app.json('/api/projects', { method: 'POST', body: { path: bad } })).status).toBe(400);
    }
    const id = await register(app, folder);
    expect((await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder } })).body.project.id).toBe(id);
    expect((await app.json('/api/projects/doesnotexist/overview')).status).toBe(404);
  });
  it('keeps keys it does not know in the registry file', async () => {
    const data = tempDir('data-pre');
    fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify({ projects: [], teamNote: 'keep me' }));
    const custom = makeApp({}, undefined, data);
    const id = await register(custom, track(plainRepo()));
    await custom.json(`/api/projects/${id}`, { method: 'DELETE' });
    expect(JSON.parse(fs.readFileSync(path.join(data, 'projects.json'), 'utf8')).teamNote).toBe('keep me');
  });
});

describe('a repository without the harness', () => {
  const app = makeApp();
  it('is reported as such and gets no harness operations', async () => {
    const id = await register(app, track(plainRepo()));
    const overview = await app.json<{ harness: { layout: string; status: string }; report: unknown }>(`/api/projects/${id}/overview`);
    expect(overview.body.harness).toMatchObject({ layout: 'none', status: 'not-configured' });
    expect(overview.body.report).toBeNull();
    expect((await app.json(`/api/projects/${id}/report`, { method: 'POST' })).status).toBe(409);
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'doctor' } })).status).toBe(409);
  });
});

describe('a repository with tasks in every state', () => {
  const app = makeApp();
  let root = '';
  let id = '';
  beforeAll(async () => { root = track(richRepo('it-rich')); id = await register(app, root); });

  it('loads the real report: doctor errors, evidence states, handoffs with Arabic text intact', async () => {
    const r = await app.json<any>(`/api/projects/${id}/report`, { method: 'POST' });
    expect(r.status).toBe(200);
    expect(r.body.statuses.doctor).toBe('failed');
    const tasks = Object.fromEntries(r.body.report.tasks.map((t: any) => [t.id, t]));
    expect(tasks['S-001/T-002'].evidence.status).toBe('fresh');
    expect(tasks['S-001/T-003'].evidence.status).toBe('stale');
    expect(tasks['S-001/T-004'].evidence.status).toBe('failed');
    expect(tasks['S-001/T-001'].evidence.status).toBe('none');
    expect(tasks['S-001/T-003'].title).toBe('استرداد المبلغ يحترم قاعدة التقريب');
    expect(r.body.report.handoff.find((h: any) => h.id === 'refund-rounding').next).toContain('قرار التقريب');
    expect(r.body.report.handoff.find((h: any) => h.id === 'legacy-export').stale).toBe(true);
    expect(r.body.statuses.verification).toBe('verified');
    expect(r.body.statuses.claudeHooks).toBe('configured');
    expect(r.body.attention.map((a: any) => a.text).join('\n')).toMatch(/S-001\/T-003 is in review with stale evidence/);
  });

  it('runs allowed checks with their real exit codes and refuses everything else', async () => {
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'tasks accept' } })).status).toBe(400);
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'report' } })).status).toBe(400);
    expect((await app.json(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'build-index' } })).status).toBe(428);
    const check = await runOp(app, id, 'tasks-check');
    expect(check).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(check.stdout).toContain('last accept run FAILED');
    const index = await runOp(app, id, 'check-index');
    expect(index.status).toBe('passed');
    const built = await runOp(app, id, 'build-index', true);
    expect(built.status).toBe('passed');
  });

  it('joins a second request for the same operation instead of starting it twice', async () => {
    const a = await app.json<{ operation: Op; joined: boolean }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'doctor' } });
    const b = await app.json<{ operation: Op; joined: boolean }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'doctor' } });
    expect(b.body.joined).toBe(true);
    expect(b.body.operation.id).toBe(a.body.operation.id);
    await waitFor(async () => (await app.json<{ operation: Op }>(`/api/operations/${a.body.operation.id}`)).body.operation.status !== 'running');
  });

  it('shows contract details and knowledge as the files state them', async () => {
    const tasks = await app.json<{ tasks: any[] }>(`/api/projects/${id}/tasks`);
    const t2 = tasks.body.tasks.find((t) => t.id === 'S-001/T-002');
    expect(t2.detail.needs).toEqual(['T-001: cart-api']);
    expect(t2.detail.writes).toEqual(['src/api/receipt/**']);
    expect(t2.detail.accept).toEqual(['git --version']);
    expect(t2.detail.reportSections.map((s: any) => s.heading)).toContain('Evidence');
    const knowledge = await app.json<any>(`/api/projects/${id}/knowledge`);
    expect(knowledge.body.entry.path).toBe('AGENTS.md');
    expect(knowledge.body.entry.text.length).toBeGreaterThan(100);
    expect(knowledge.body.index.files.length).toBeGreaterThan(10);
    expect(knowledge.body.skills.map((s: any) => s.name)).toContain('harness-kit');
  });

  it('follows no link out of the project: junctioned files are neither listed nor opened', async () => {
    const outside = track(tempDir('outside'));
    fs.writeFileSync(path.join(outside, 'secret.md'), 'TOP SECRET');
    fs.mkdirSync(path.join(outside, 'T-001-evil'));
    fs.writeFileSync(path.join(outside, 'T-001-evil', 'CONTRACT.md'), '---\nid: T-001\nscope: S-009\ntitle: smuggled\n---\n');
    fs.symlinkSync(outside, path.join(root, '.agents', 'linked'), 'junction');
    fs.mkdirSync(path.join(root, '.agents', 'tasks', 'S-009-evil'), { recursive: true });
    fs.symlinkSync(path.join(outside, 'T-001-evil'), path.join(root, '.agents', 'tasks', 'S-009-evil', 'T-001-evil'), 'junction');
    const file = await app.json(`/api/projects/${id}/file?path=${encodeURIComponent('.agents/linked/secret.md')}`);
    expect(file.status).not.toBe(200);
    expect(JSON.stringify(file.body)).not.toContain('TOP SECRET');
    const tasks = await app.json<{ tasks: any[] }>(`/api/projects/${id}/tasks`);
    expect(tasks.body.tasks.some((t) => t.id === 'S-009/T-001')).toBe(false);
    fs.rmSync(path.join(root, '.agents', 'linked'));
    fs.rmSync(path.join(root, '.agents', 'tasks', 'S-009-evil'), { recursive: true });
  });

  it('opens Markdown under .agents only', async () => {
    expect((await app.json(`/api/projects/${id}/file?path=${encodeURIComponent('.agents/HARNESS.md')}`)).status).toBe(200);
    for (const bad of ['README.md', '.agents/../README.md', '.agents/../../../etc/passwd.md', path.join(root, '.agents/HARNESS.md'), '.agents/index.generated.json']) {
      expect((await app.json(`/api/projects/${id}/file?path=${encodeURIComponent(bad)}`)).status).toBe(400);
    }
  });
});

describe('failures and cancellation', () => {
  it('a failing verification command fails visibly with its output', async () => {
    const app = makeApp();
    const root = track(harnessRepo('it-fail'));
    setScopes(root);
    const file = path.join(root, '.agents/harness/scopes.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"git --version"', '"Write-Error broken-build; exit 3"'));
    fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print("x")\n');
    git(root, 'add', '-A');
    const id = await register(app, root);
    const op = await runOp(app, id, 'verify-execute', true);
    expect(op.status).toBe('failed');
    expect(op.stdout + op.stderr).toMatch(/VERIFICATION FAILED|FAIL/);
  });

  it('cancelling a long verification stops it promptly', async () => {
    const app = makeApp();
    const root = track(harnessRepo('it-cancel'));
    setScopes(root);
    const file = path.join(root, '.agents/harness/scopes.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"git --version"', '"Start-Sleep -Seconds 120"'));
    fs.writeFileSync(path.join(root, 'src/app/main.py'), 'print("y")\n');
    git(root, 'add', '-A');
    const id = await register(app, root);
    const started = await app.json<{ operation: Op }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'verify-execute', confirm: true } });
    await new Promise((r) => setTimeout(r, 3_000));
    expect((await app.json<{ cancelled: boolean }>(`/api/operations/${started.body.operation.id}/cancel`, { method: 'POST' })).body.cancelled).toBe(true);
    const done = await waitFor(async () => {
      const r = await app.json<{ operation: Op }>(`/api/operations/${started.body.operation.id}`);
      return r.body.operation.status !== 'running' && r.body.operation;
    }, 20_000);
    expect(done.status).toBe('cancelled');
    expect(done.durationMs).toBeLessThan(20_000);
  });

  it('a missing PowerShell is reported as not installed', async () => {
    const app = makeApp({ ACC_PWSH: path.join(tempDir('nopwsh'), 'pwsh-missing.exe') });
    const id = await register(app, track(harnessRepo('it-nopwsh')));
    const op = await runOp(app, id, 'doctor');
    expect(op.status).toBe('not-installed');
    expect(op.message).toMatch(/PowerShell 7/);
    const overview = await app.json<any>(`/api/projects/${id}/report`, { method: 'POST' });
    expect(overview.body.report).toBeNull();
    expect(overview.body.reportError).toMatch(/not found/);
  });

  it('a project whose folder vanished is reported, not crashed on', async () => {
    const app = makeApp();
    const root = plainRepo('it-gone');
    const id = await register(app, root);
    removeTree(root);
    expect((await app.json(`/api/projects/${id}/overview`)).status).toBe(410);
  });
});
