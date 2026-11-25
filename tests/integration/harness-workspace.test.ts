import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { CommandRulesResponse, FileResponse, HarnessWorkspace, KitChangesResponse, KitPlanResponse, KitSource, KitState } from '../../contracts/api.ts';
import { GATE_COMMAND_RULES } from '../../server/src/features/harness/index.ts';
import { isKitPath } from '../../server/src/features/harness/kit-project.ts';
import { BUNDLED_KIT_DIR } from '../../server/src/shared/config.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { git, harnessRecords, harnessRepo, KIT, kit, plainRepo, removeTree } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

describe('the harness workspace and kit routes', () => {
  it('serve a project\'s .agents records, its kit version and an update plan, read-only', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = harnessRepo('workspace');
    dirs.push(root);
    harnessRecords(root);
    fs.appendFileSync(path.join(root, '.agents/specs/02-refunds.md'), '\npassword = hunter2-secret-value harness-allow-secret\n');
    git(root, 'add', '-A');
    kit(root, 'build-index');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'records\n\nApproved-by: fixture');
    const before = git(root, 'status', '--porcelain');
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;

    const ws = await app.json<HarnessWorkspace>(`/api/projects/${id}/harness`);
    expect(ws.status).toBe(200);
    expect(ws.body.specs.map((s) => s.number)).toEqual(['01', '02']);
    expect(ws.body.specs[0].tasks).toEqual(['S-001/T-005']);
    expect(ws.body.decisions[0].facts.Status).toBe('OPEN');

    const file = await app.json<FileResponse>(`/api/projects/${id}/file?path=${encodeURIComponent('.agents/specs/02-refunds.md')}`);
    expect(file.body.text).not.toContain('hunter2-secret-value');

    const changes = await app.json<KitChangesResponse>('/api/kit/changes');
    expect(changes.status).toBe(200);
    expect(changes.body.commits.length).toBeGreaterThan(0);
    expect(changes.body.commits.length).toBeLessThanOrEqual(app.config.kitLogCommits);
    expect(changes.body.projects).toEqual([expect.objectContaining({ id, behind: 0, since: [] })]);

    const plan = await app.json<KitPlanResponse>(`/api/projects/${id}/kit-plan`);
    expect(plan.body).toMatchObject({ known: true, layout: 'current' });
    expect(plan.body.files.some((f) => f.action === 'keep')).toBe(true);
    expect(git(root, 'status', '--porcelain')).toBe(before);
  });

  it('installs the kit built into ERZA through the install operation, stamped with its VERSION, and doctor passes', async () => {
    const app = makeApp();
    const root = plainRepo('built-in');
    dirs.push(root);
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    const started = await app.json<{ operation: { id: string } }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'install-kit', confirm: true } });
    expect(started.status).toBe(202);
    const done = await waitFor(async () => {
      const op = (await app.json<{ operation: { status: string; stdout: string; stderr: string } }>(`/api/operations/${started.body.operation.id}`)).body.operation;
      return op.status !== 'running' && op;
    });
    expect(done.status, done.stderr || done.stdout).toBe('passed');
    const rules = await waitFor(async () => { const r = (await app.json<CommandRulesResponse>(`/api/projects/${id}/command-rules`)).body.rules; return r.length > 0 && r; });
    expect(rules.map((r) => r.pattern)).toEqual([...GATE_COMMAND_RULES]);

    const version = fs.readFileSync(path.join(BUNDLED_KIT_DIR, 'VERSION'), 'utf8').trim();
    expect(fs.readFileSync(path.join(root, '.claude/harness-kit.version'), 'utf8')).toMatch(new RegExp(`^${version} \\d{4}-\\d{2}-\\d{2}( profile=\\w+)?\\r?\\n$`));
    expect((await app.json<KitSource>('/api/kit')).body).toEqual({ dir: BUNDLED_KIT_DIR, builtIn: true, available: true, version, error: null });
    expect((await app.json<KitChangesResponse>('/api/kit/changes')).body.projects).toEqual([expect.objectContaining({ id, stamp: version, behind: 0, since: [] })]);

    git(root, 'add', '-A');
    kit(root, 'build-index');
    git(root, 'add', '-A');
    const doctor = kit(root, 'doctor', '-Json');
    expect(doctor.status, doctor.stdout).toBe(0);
    expect(JSON.parse(doctor.stdout)).toMatchObject({ passed: true });
  });

  it('caps the kit history at ACC_KIT_LOG_COMMITS and leaves projects without the kit out', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_KIT_LOG_COMMITS: '2' });
    const root = plainRepo('no-kit');
    dirs.push(root);
    await app.json('/api/projects', { method: 'POST', body: { path: root } });
    const kit = await app.json<KitChangesResponse>('/api/kit/changes');
    expect(kit.body.commits).toHaveLength(2);
    expect(kit.body.projects).toEqual([]);
  });

  it('lists the kit installed in a project and opens only its files: allowlist, traversal, redaction and size cap', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT, ACC_KIT_FILE_LIMIT: '30', ACC_FILE_LIMIT_CHARS: '5000' });
    const root = harnessRepo('kit-state');
    dirs.push(root);
    fs.writeFileSync(path.join(root, '.agents/HARNESS.md'), `# Harness\n\napi_key = sk-ant-${'a'.repeat(30)} harness-allow-secret\n${'x'.repeat(6000)}\n`);
    fs.writeFileSync(path.join(root, '.claude/settings.local.json'), '{"mine": true}');
    fs.writeFileSync(path.join(root, 'secret.txt'), 'not a kit file');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'harness notes');
    fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git/hooks/pre-commit'), '#!/bin/sh\npwsh -File .claude/scripts/workflow/workflow.ps1 doctor\n');
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;

    const state = await app.json<KitState>(`/api/projects/${id}/kit`);
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ layout: 'current', truncated: true, scopes: 0, commitCheck: true });
    expect(state.body.files).toHaveLength(30);
    expect(state.body.files.map((f) => f.path)).toContain('AGENTS.md');
    expect(state.body.files.every((f) => isKitPath(f.path) && /^[0-9a-f]{12}$/.test(f.sha))).toBe(true);
    expect(state.body.files.some((f) => f.path === '.claude/settings.local.json')).toBe(false);
    expect(state.body.history.map((c) => c.subject)).toEqual(['harness notes', 'install harness']);

    const file = await app.json<FileResponse>(`/api/projects/${id}/kit/file?path=${encodeURIComponent('.agents/HARNESS.md')}`);
    expect(file.status).toBe(200);
    expect(file.body.text).not.toContain('sk-ant-');
    expect(file.body.redacted).toBeGreaterThan(0);
    expect(file.body).toMatchObject({ truncated: true });
    expect(file.body.text.length).toBeLessThanOrEqual(5000);

    for (const asked of ['secret.txt', '.claude/settings.local.json', '.agents/../secret.txt', '../outside.md', '.agents/./HARNESS.md', '.agents\\HARNESS.md', 'C:/Windows/win.ini', '/etc/passwd', '.agents//HARNESS.md', '']) {
      expect((await app.json(`/api/projects/${id}/kit/file?path=${encodeURIComponent(asked)}`)).status, asked).toBe(400);
    }
    expect((await app.json(`/api/projects/${id}/kit/file?path=${encodeURIComponent('.agents/nope.md')}`)).status).toBe(404);
  });

  it('sees the commit check a kit 2.0 install wires as commit-msg', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = harnessRepo('kit-commit-msg');
    dirs.push(root);
    fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git/hooks/commit-msg'), '#!/bin/sh\n# agent-harness-kit commit-check\nexec sh "$root/.claude/scripts/workflow/workflow" commit-check -MessageFile "$1"\n');
    fs.rmSync(path.join(root, '.git/hooks/pre-commit'), { force: true });
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    expect((await app.json<KitState>(`/api/projects/${id}/kit`)).body.commitCheck).toBe(true);
  });

  it('reports a project without the kit as not installed, with nothing listed', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = plainRepo('kit-none');
    dirs.push(root);
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    const state = await app.json<KitState>(`/api/projects/${id}/kit`);
    expect(state.body).toMatchObject({ layout: 'none', stamp: null, files: [], truncated: false, scopes: null, commitCheck: false, history: [] });
  });
});
