import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir, testCodexPolicy } from '../support/fixture.ts';
import { passEnv } from '../support/pass-env.ts';

// Codex's thread takes a permission profile in place of a sandbox mode; a stand-in app-server records what it was asked for.
const FAKE = path.join(import.meta.dirname, '..', 'support', 'fake-app-server.mjs');
const log = path.join(tempDir('codex-profile-log'), 'threads.jsonl');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); delete process.env.FAKE_THREAD_LOG; });

function appWith(mode: string, ready: boolean): TestApp {
  process.env.FAKE_THREAD_LOG = log;
  const provider = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: { outputChars: 4_000, summaryChars: 400 }, transport: 'app-server', startupTimeoutMs: 10_000, stopGraceMs: 400, clientName: 'test', launch: { command: process.execPath, args: [FAKE] } });
  const dataDir = tempDir('data');
  const config = loadConfig({ ...isolatedEnv(dataDir), ACC_AGENT_SANDBOX: mode, ACC_AGENT_SANDBOX_SCOPE: 'all' });
  const sandbox = new AgentSandbox(config, { dataDir, appRoot: 'C:/erza', load: async () => null, codex: async () => (ready ? { available: true, backend: 'codex', reason: '' } : { available: false, backend: null, reason: "Codex's Windows sandbox is not ready (needsSetup)." }), platform: 'win32' });
  const app = makeApp({ ACC_AGENT_SANDBOX: mode, ACC_AGENT_SANDBOX_SCOPE: 'all' }, [provider], dataDir, { sandbox });
  app.sessions.setSandbox(sandbox.prepare);
  return app;
}

async function run(app: TestApp, sessionMode: string): Promise<SessionRecord> {
  const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `Codex ${dirs.length}` } })).body;
  dirs.push(project.path);
  const { session } = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'codex', prompt: 'hello', mode: sessionMode } })).body;
  return waitFor(async () => { const r = app.sessions.get(session.id)!; return !['starting', 'running', 'awaiting-approval'].includes(r.status) && r; }, 30_000);
}

const threads = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> });
const profile = (p: Record<string, unknown>) => ((p.config as Record<string, unknown>).permissions as { erza: { filesystem: Record<string, unknown> } }).erza.filesystem;

describe('Codex under the agent sandbox', () => {
  it('opens a sandboxed never-asking thread on a profile that denies the data folder, with no sandbox mode beside it', async () => {
    fs.rmSync(log, { force: true });
    const app = appWith('preferred', true);
    const record = await run(app, 'sandboxed');
    expect(record.status).toBe('completed');
    expect(record.sandbox).toMatchObject({ active: true, backend: 'codex' });
    const { params } = threads().at(-1)!;
    expect(params.approvalPolicy).toBe('never');
    expect(params).not.toHaveProperty('sandbox');
    expect((params.config as Record<string, unknown>).default_permissions).toBe('erza');
    expect(profile(params)[app.config.dataDir.replace(/\\/g, '/')]).toBe('deny');
    expect(profile(params)[':workspace_roots']).toEqual({ '.': 'write' });
  });

  it('puts the data-folder deny into the asking modes too, and keeps asking', async () => {
    fs.rmSync(log, { force: true });
    const app = appWith('required', true);
    await run(app, 'read-only');
    const { params } = threads().at(-1)!;
    expect(params.approvalPolicy).toBe('on-request');
    expect(params).not.toHaveProperty('sandbox');
    expect(profile(params)[':workspace_roots']).toEqual({ '.': 'read' });
    expect(profile(params)[app.config.dataDir.replace(/\\/g, '/')]).toBe('deny');
  });

  it('keeps today\'s sandbox mode, with a note on the session, when Codex\'s sandbox is not ready in preferred mode', async () => {
    fs.rmSync(log, { force: true });
    const record = await run(appWith('preferred', false), 'workspace-write');
    expect(record.sandbox?.active).toBe(false);
    expect(record.events.find((e) => e.kind === 'log' && e.text.includes('not ready'))).toBeDefined();
    const { params } = threads().at(-1)!;
    expect(params.sandbox).toBe('workspace-write');
    expect((params.config as Record<string, unknown>).default_permissions).toBeUndefined();
  });

  it('does not start in required mode when Codex\'s sandbox is not ready, and never opens a thread', async () => {
    fs.rmSync(log, { force: true });
    const record = await run(appWith('required', false), 'workspace-write');
    expect(record.status).toBe('failed');
    expect(fs.existsSync(log)).toBe(false);
  });

  it('refuses the never-asking mode when the sandbox is not ready, even in preferred mode', async () => {
    fs.rmSync(log, { force: true });
    const record = await run(appWith('preferred', false), 'sandboxed');
    expect(record.status).toBe('failed');
    const error = record.events.find((e) => e.kind === 'error');
    expect(error && error.kind === 'error' && error.message).toMatch(/relies on the sandbox/);
    expect(fs.existsSync(log)).toBe(false);
  });
});
