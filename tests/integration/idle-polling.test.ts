import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HealthResponse, InboxResponse, Project } from '../../contracts/api.ts';
import { readGitState } from '../../server/src/features/projects/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { folderWatch } from '../../server/src/shared/folder-watch.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { isolatedEnv, makeApp, type TestApp } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const count = (name: string) => perfCounts()[name] ?? 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const providers = () => [scriptedProvider('writing', async () => {})];
const inbox = async (app: TestApp) => (await app.json<InboxResponse>('/api/inbox')).body;
const register = async (app: TestApp, root: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
const hook = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'pwsh -File guard.ps1' }] }] } });

afterEach(() => folderWatch.configure({ enabled: false, max: 0, skip: [] }));

describe('what an idle Home tab makes the server do', () => {
  it('scans a project folder once while its startup files are unchanged, and at once when one changes', async () => {
    const app = makeApp({ ACC_INBOX_RUNS_CACHE_MS: '600000' }, providers());
    const root = plainRepo('idle-runs');
    const project = await register(app, root);
    await inbox(app);
    const before = count('runs-scan');
    for (let i = 0; i < 5; i++) await inbox(app);
    expect(count('runs-scan')).toBe(before);

    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), hook);
    expect((await inbox(app)).items.some((i) => i.id === `runs:${project.id}`)).toBe(true);
    expect(count('runs-scan')).toBe(before + 1);
  });

  it('reads a separate copy once while it stays clean, and again when a file in it changes', async () => {
    const dataDir = tempDir('idle-copy-data');
    const app = makeApp({ ACC_ARTIFACT_WATCH: '1', ACC_ISOLATION_DIR: tempDir('idle-copies') }, providers(), dataDir);
    folderWatch.configure({ enabled: true, max: 64, skip: [] });
    const project = await register(app, plainRepo('idle-copy'));
    await app.services.isolation.prepare(app.services.registry.get(project.id)!, 'idle');
    const copy = app.services.isolation.active()[0];
    await sleep(100);
    expect(await app.services.isolation.untouched(copy)).toBe(true);
    expect(await app.services.isolation.untouched(copy)).toBe(true);
    const before = count('worktree-status');
    for (let i = 0; i < 5; i++) expect(await app.services.isolation.untouched(copy)).toBe(true);
    expect(count('worktree-status')).toBe(before);

    fs.writeFileSync(path.join(copy.path, 'new.txt'), 'x');
    let touched = false;
    for (let i = 0; i < 100 && !touched; i++) { await sleep(20); touched = !(await app.services.isolation.untouched(copy)); }
    expect(touched).toBe(true);
  });

  it('reads a folder that is not a repository once, and again as soon as it becomes one', async () => {
    const config = loadConfig({ ...isolatedEnv(tempDir('idle-nogit')), ACC_ARTIFACT_WATCH: '1', ACC_GIT_CACHE_MS: '1' });
    folderWatch.configure({ enabled: true, max: 64, skip: config.artifactSkipDirs });
    const folder = tempDir('idle-plain-folder');
    expect((await readGitState(config, folder)).isRepository).toBe(false);
    const before = count('git-read');
    for (let i = 0; i < 5; i++) { await sleep(5); expect((await readGitState(config, folder)).isRepository).toBe(false); }
    expect(count('git-read')).toBe(before);

    git(folder, 'init', '-q');
    expect((await readGitState(config, folder)).isRepository).toBe(true);
  });

  it('answers the bridge liveness ping without starting a single version probe', async () => {
    let probes = 0;
    const app = makeApp({}, providers(), tempDir('idle-ping'), { toolchain: async () => { probes++; return { tools: [], providers: {}, checkedAt: '' }; } });
    const ping = await app.json<{ ok: boolean }>('/api/health?ping=1');
    expect(ping.body).toEqual({ ok: true });
    expect(probes).toBe(0);
    const full = await app.json<HealthResponse>('/api/health');
    expect(full.body.providers.length).toBeGreaterThan(0);
    expect(probes).toBe(1);
  });
});
