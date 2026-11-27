import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { CheckResult, SandboxStatus, SetupScreenResponse } from '../../contracts/api.ts';
import table from '../../server/src/features/setup/installers.json' with { type: 'json' };
import { downloadOffer, fetchRuntime, integrityOf } from '../../server/src/features/setup/download.ts';
import { installOffer, wingetCommand } from '../../server/src/features/setup/installers.ts';
import { commandLine } from '../../server/src/features/setup/launch.ts';
import { setupRoutes } from '../../server/src/features/setup/routes.ts';
import { agentRows, computerRows, windowsBuild, type RowInputs } from '../../server/src/features/setup/rows.ts';
import { firstLanguage, opensItself, SetupStateFile } from '../../server/src/features/setup/state.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { refreshPath } from '../../server/src/shared/executables.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { CREDENTIAL_KEY, type Credential } from '../../server/src/shared/security.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const INSTALLERS = table as Record<string, { winget: string | null; page: string; elevates: boolean }>;
const OFFICIAL: Record<string, string> = {
  git: 'git-scm.com', pwsh: 'learn.microsoft.com', ollama: 'ollama.com', claude: 'code.claude.com', codex: 'developers.openai.com',
  docker: 'docs.docker.com', winget: 'apps.microsoft.com', windows: 'support.microsoft.com',
};
const check = (id: string, state: CheckResult['state'], detail = 'x'): CheckResult => ({ id, label: id, state, detail, fix: null });
const SANDBOX: SandboxStatus = { mode: 'preferred', scope: 'risky', unattendedRequiredFrom: '2999-12-31', unattendedRequired: false, claude: { available: true, backend: 'mxc', reason: '' }, codex: { available: false, backend: null, reason: 'Codex is not installed.' } };

describe('installers', () => {
  it('offers only the official page of each program, over https', () => {
    expect(Object.keys(INSTALLERS).sort()).toEqual(Object.keys(OFFICIAL).sort());
    for (const [id, row] of Object.entries(INSTALLERS)) {
      const url = new URL(row.page);
      expect(url.protocol, id).toBe('https:');
      expect(url.hostname, id).toBe(OFFICIAL[id]);
    }
  });

  it('builds the one winget command from the table, from the winget source, and pages only when winget is off', () => {
    expect(installOffer('git', true)).toEqual({ command: 'winget install --id Git.Git --exact --source winget', page: INSTALLERS.git.page, elevates: true });
    expect(installOffer('pwsh', true)?.command).toBe('winget install --id Microsoft.PowerShell --exact --source winget');
    expect(installOffer('codex', true)?.command).toBeNull();
    expect(installOffer('docker', true)?.command).toBeNull();
    for (const id of Object.keys(INSTALLERS)) expect(installOffer(id, false)?.command, id).toBeNull();
    expect(installOffer('evil', true)).toBeNull();
    expect(installOffer('__proto__', true)).toBeNull();
    expect(() => wingetCommand('Git.Git & calc')).toThrow();
  });

  it('quotes a path for cmd and refuses what cmd would expand', () => {
    expect(commandLine(['C:\\Program Files\\x\\claude.exe', 'auth', 'login'])).toBe('"C:\\Program Files\\x\\claude.exe" auth login');
    expect(commandLine(['C:\\a&b\\codex.exe', 'login'])).toBe('"C:\\a&b\\codex.exe" login');
    for (const bad of ['C:\\%TEMP%\\x.exe', 'C:\\"x.exe', 'a\nb', '']) expect(() => commandLine([bad, 'login'])).toThrow();
  });
});

describe('refreshPath', () => {
  it('adds folders saved in the registry after start, once, keeping the order the process had', () => {
    const env: NodeJS.ProcessEnv = { PATH: ['C:\\Windows', 'D:\\node'].join(path.delimiter), LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
    const added = refreshPath(() => ['C:\\Windows;C:\\Program Files\\Git\\cmd', '%LOCALAPPDATA%\\Programs\\Ollama;c:\\windows;'], env);
    expect(added).toEqual(['C:\\Program Files\\Git\\cmd', 'C:\\Users\\me\\AppData\\Local\\Programs\\Ollama']);
    expect(env.PATH).toBe(['C:\\Windows', 'D:\\node', ...added].join(path.delimiter));
    expect(refreshPath(() => ['C:\\Program Files\\Git\\cmd'], env)).toEqual([]);
  });
});

const inputs = (over: Partial<RowInputs> = {}): RowInputs => ({
  checks: [check('disk', 'pass', '120.0 GB free'), check('git', 'fail', 'not found'), check('pwsh', 'pass', '5.1.26100'), check('sandbox', 'skip'), check('ollama', 'skip'),
    check('claude', 'pass', '2.1.0, signed in'), check('codex', 'warn', '0.167.0, not signed in'), check('gemini', 'skip'), check('agy', 'skip'), check('grok', 'pass', '1.0')],
  sandbox: SANDBOX, windowsBuild: 26300, minWindowsBuild: 17763,
  winget: { found: true, detail: 'v1.12' }, pwsh7: { found: false, detail: 'not found' }, wingetOn: true,
  signIn: { claude: null, codex: '"C:\\x y\\codex.exe" login' }, hint: (id) => `install ${id}`, download: () => null, off: () => false,
  ...over,
});

describe('setup rows', () => {
  it('reads each computer row from its check, amber for a missing recommended program and grey for an optional one', () => {
    const rows = Object.fromEntries(computerRows(inputs()).map((r) => [r.id, r]));
    expect(rows.windows).toMatchObject({ need: 'required', state: 'pass', install: null });
    expect(rows.git).toMatchObject({ need: 'recommended', state: 'warn', install: { command: 'winget install --id Git.Git --exact --source winget' } });
    expect(rows.pwsh).toMatchObject({ state: 'warn', detail: '5.1.26100' });
    expect(rows.isolation).toMatchObject({ state: 'pass' });
    expect(rows.docker).toMatchObject({ need: 'optional', state: 'skip', install: { command: null } });
    expect(rows.ollama.install?.command).toBe('winget install --id Ollama.Ollama --exact --source winget');
    expect(computerRows(inputs({ windowsBuild: 10586 }))[0]).toMatchObject({ state: 'warn', install: { command: null } });
    expect(computerRows(inputs({ pwsh7: { found: true, detail: '7.5.1' } })).find((r) => r.id === 'pwsh')).toMatchObject({ state: 'pass', install: null });
  });

  it('says isolation is missing when it is off or no runtime has it', () => {
    const off = computerRows(inputs({ sandbox: { ...SANDBOX, mode: 'off' } })).find((r) => r.id === 'isolation');
    expect(off).toMatchObject({ state: 'warn', detail: 'ACC_AGENT_SANDBOX is off' });
    const none = computerRows(inputs({ sandbox: { ...SANDBOX, claude: { available: false, backend: null, reason: 'No container.' } } })).find((r) => r.id === 'isolation');
    expect(none?.state).toBe('warn');
  });

  it('offers page-only installs when winget is off', () => {
    for (const r of computerRows(inputs({ wingetOn: false }))) expect(r.install?.command ?? null, r.id).toBeNull();
  });

  it('marks an agent signed in, there but signed out with its sign-in command, or missing', () => {
    const rows = Object.fromEntries(agentRows(inputs()).map((r) => [r.id, r]));
    expect(rows.claude).toMatchObject({ state: 'pass', signIn: null, install: { command: 'winget install --id Anthropic.ClaudeCode --exact --source winget' } });
    expect(rows.codex).toMatchObject({ state: 'warn', signIn: '"C:\\x y\\codex.exe" login', install: { command: null } });
    expect(rows.gemini).toMatchObject({ need: 'optional', state: 'skip', hint: 'install gemini' });
    expect(rows.grok).toMatchObject({ state: 'pass', hint: null });
    const offer = { package: '@openai/codex-win32-x64', version: '1.0.0', url: 'https://registry.npmjs.org/x.tgz', integrity: 'sha512-x', target: 'T' };
    const missing = agentRows(inputs({ checks: [check('codex', 'fail', 'not found')], signIn: {}, download: () => offer })).find((r) => r.id === 'codex');
    expect(missing).toMatchObject({ state: 'fail', signIn: null, download: offer });
    expect(agentRows(inputs({ download: () => offer })).find((r) => r.id === 'claude')?.download).toBeNull();
  });

  it('a program that is not installed is missing with no sign-in, and a switched-off agent is never ready', () => {
    const absent = agentRows(inputs({ checks: [check('claude', 'warn', 'not installed (looked at C:/x/claude.exe)')], signIn: { claude: 'claude auth login' } })).find((r) => r.id === 'claude');
    expect(absent).toMatchObject({ state: 'fail', signIn: null });
    const rows = Object.fromEntries(agentRows(inputs({ off: (id) => id === 'grok' })).map((r) => [r.id, r]));
    expect(rows.grok).toMatchObject({ state: 'skip', off: true, hint: null });
    expect(rows.gemini.off).toBe(false);
  });

  it('reads the Windows build from the release', () => {
    expect(windowsBuild('10.0.26300')).toBe(26300);
    expect(windowsBuild('6.8.0-generic')).toBeNull();
  });
});

describe('setup state', () => {
  const file = () => new SetupStateFile(new Store(tempDir('setup')), { uiLanguage: 'auto' });

  it('starts on Welcome in the system language until the person chooses', () => {
    expect(firstLanguage({ uiLanguage: 'auto' }, 'ar-JO')).toBe('ar');
    expect(firstLanguage({ uiLanguage: 'auto' }, 'en-GB')).toBe('en');
    expect(firstLanguage({ uiLanguage: 'en' }, 'ar-JO')).toBe('en');
    const f = file();
    expect(f.saved()).toBeNull();
    expect(f.current()).toMatchObject({ version: 1, step: 'welcome', skipped: [], finishedAt: null });
  });

  it('resumes on the saved screen and language, as after a restart', () => {
    const store = new Store(tempDir('setup'));
    new SetupStateFile(store, { uiLanguage: 'auto' }).change({ language: 'ar', step: 'keys', skipped: ['git'] });
    expect(new SetupStateFile(store, { uiLanguage: 'en' }).current()).toEqual({ version: 1, language: 'ar', step: 'keys', skipped: ['git'], finishedAt: null });
  });

  it('keeps only its own fields: a key sent along is never written to setup.json', () => {
    const store = new Store(tempDir('setup'));
    const f = new SetupStateFile(store, { uiLanguage: 'auto' });
    f.change({ step: 'keys', key: 'sk-canary-0123456789abcdef0123', value: 'sk-canary-0123456789abcdef0123' });
    expect(fs.readFileSync(path.join(store.dir, 'setup.json'), 'utf8')).not.toContain('canary');
    for (const bad of [{ step: 'nowhere' }, { language: 'fr' }, { skipped: ['rm -rf'] }, { finishedAt: 'soon' }]) expect(() => f.change(bad), JSON.stringify(bad)).toThrow(HttpError);
  });

  it('runs again from Welcome without touching anything else', () => {
    const f = file();
    f.change({ language: 'ar', step: 'done', skipped: ['docker'], finishedAt: new Date().toISOString() });
    expect(f.reset()).toEqual({ version: 1, language: 'ar', step: 'welcome', skipped: [], finishedAt: null });
  });

  it('opens by itself for a new data folder with no project, and again until setup is finished or skipped', () => {
    expect(opensItself(null, 0)).toBe(true);
    expect(opensItself(null, 1)).toBe(false);
    expect(opensItself({ version: 1, language: 'ar', step: 'keys', skipped: [], finishedAt: null }, 1)).toBe(true);
    expect(opensItself({ version: 1, language: 'en', step: 'keys', skipped: [], finishedAt: '2026-11-23T00:00:00.000Z' }, 0)).toBe(false);
  });
});

describe('setup routes', () => {
  function world(credential: Credential = { kind: 'browser' }, tarball = new TextEncoder().encode('codex package')) {
    const dir = tempDir('setup-routes');
    const root = tempDir('setup-root');
    const name = '@openai/codex-win32-x64';
    fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages: { [`node_modules/${name}`]: { version: '0.1.0', resolved: 'https://registry.npmjs.org/@openai/codex/-/codex-0.1.0-win32-x64.tgz', integrity: integrityOf(new TextEncoder().encode('codex package')) } } }));
    const fetched: string[] = [];
    const config = loadConfig({ ...isolatedEnv(dir), ACC_SETUP_WINGET: '1', ACC_SETUP_SEARCH_DIRS: dir });
    const launched: string[] = [];
    const audits: string[] = [];
    const routes = setupRoutes({
      config, store: new Store(dir), audit: (n) => audits.push(`${n.action} ${n.detail ?? ''}`), hint: () => null, projects: () => 0, refreshPath: () => {},
      checks: async () => inputs().checks, sandbox: async () => SANDBOX,
      run: async (command) => ({ found: true, code: 0, out: command === 'winget' ? 'v1.12.0' : '7.5.0' }),
      launch: (line) => { launched.push(line); },
      root,
      download: {
        fetch: (async (url: string) => { fetched.push(url); return new Response(tarball); }) as typeof fetch,
        untar: (_archive, into) => { fs.mkdirSync(path.join(into, 'package'), { recursive: true }); fs.writeFileSync(path.join(into, 'package', 'package.json'), '{}'); },
      },
    });
    const app = new Hono();
    app.onError((e, c) => c.json({ error: e.message }, e instanceof HttpError ? (e.status as 400) : 500));
    app.use('*', async (c, next) => { c.set(CREDENTIAL_KEY as never, credential as never); await next(); });
    app.route('/', routes);
    return { app, launched, audits, root, fetched, target: path.join(root, 'node_modules', '@openai', 'codex-win32-x64') };
  }

  it('runs exactly the command the confirm showed, for every row that has one', async () => {
    const w = world();
    const shown = (await (await w.app.request('/api/setup')).json()) as SetupScreenResponse;
    expect(shown.autoOpen).toBe(true);
    const rows = [...shown.computer, ...shown.agents].filter((r) => r.install?.command);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const res = await w.app.request(`/api/setup/install/${r.id}`, { method: 'POST' });
      expect(res.status, r.id).toBe(200);
      expect(w.launched.at(-1), r.id).toBe(r.install!.command);
    }
    expect(w.audits.filter((a) => a.startsWith('install started'))).toHaveLength(rows.length);
  });

  it('refuses a page-only program, an unknown id, a missing id and any body, starting nothing', async () => {
    const w = world();
    expect((await w.app.request('/api/setup/install/docker', { method: 'POST' })).status).toBe(409);
    expect((await w.app.request('/api/setup/install/notepad', { method: 'POST' })).status).toBe(400);
    expect((await w.app.request('/api/setup/install/', { method: 'POST' })).status).toBe(400);
    expect((await w.app.request('/api/setup/install/git', { method: 'POST', body: '{"command":"calc"}' })).status).toBe(400);
    expect(w.launched).toEqual([]);
  });

  it('refuses the token file and anything that is not the page on this computer', async () => {
    for (const credential of [{ kind: 'owner', cli: true }, { kind: 'session', sessionId: 's1' }] as Credential[]) {
      const w = world(credential);
      for (const route of ['/api/setup/install/git', '/api/setup/sign-in/codex', '/api/setup/download/codex', '/api/setup/reset']) expect((await w.app.request(route, { method: 'POST' })).status, route).toBe(403);
      expect(w.launched).toEqual([]);
    }
  });

  it('signs in with the command the row showed, and only for a listed agent', async () => {
    const w = world();
    const shown = (await (await w.app.request('/api/setup')).json()) as SetupScreenResponse;
    const agent = shown.agents.find((r) => r.signIn);
    if (agent) {
      expect((await w.app.request(`/api/setup/sign-in/${agent.id}`, { method: 'POST' })).status).toBe(200);
      expect(w.launched).toEqual([agent.signIn]);
    }
    expect((await w.app.request('/api/setup/sign-in/notepad', { method: 'POST' })).status).toBe(400);
  });
});

const REGISTRY = 'https://registry.npmjs.org/';

describe('downloading a missing agent program', () => {
  const lock = (root: string, resolved: string, integrity: string) => fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@openai/codex-win32-x64': { version: '1.2.3', resolved, integrity } } }));
  const untar = (_a: string, into: string) => { fs.mkdirSync(path.join(into, 'package'), { recursive: true }); fs.writeFileSync(path.join(into, 'package', 'package.json'), '{}'); };

  it('offers only the version, registry address and sha512 the lockfile pins', () => {
    const root = tempDir('pin');
    expect(downloadOffer(root, 'codex', REGISTRY)).toBeNull();
    lock(root, 'https://registry.npmjs.org/@openai/codex/-/codex-1.2.3-win32-x64.tgz', 'sha512-abc');
    expect(downloadOffer(root, 'codex', REGISTRY)).toEqual({ package: '@openai/codex-win32-x64', version: '1.2.3', url: 'https://registry.npmjs.org/@openai/codex/-/codex-1.2.3-win32-x64.tgz', integrity: 'sha512-abc', target: path.join(root, 'node_modules', '@openai', 'codex-win32-x64') });
    lock(root, 'https://evil.example/codex.tgz', 'sha512-abc');
    expect(downloadOffer(root, 'codex', REGISTRY)).toBeNull();
    lock(root, 'https://registry.npmjs.org/x.tgz', 'sha1-abc');
    expect(downloadOffer(root, 'codex', REGISTRY)).toBeNull();
    expect(downloadOffer(root, 'notepad', REGISTRY)).toBeNull();
  });

  it('installs a checked package where the SDK looks, and refuses one whose checksum differs, leaving nothing', async () => {
    const root = tempDir('fetch');
    const bytes = new TextEncoder().encode('real');
    const o = { package: '@openai/codex-win32-x64', version: '1', url: 'https://registry.npmjs.org/x.tgz', integrity: integrityOf(bytes), target: path.join(root, 'node_modules', '@openai', 'codex-win32-x64') };
    await expect(fetchRuntime(o, { fetch: (async () => new Response(new TextEncoder().encode('tampered'))) as typeof fetch, untar, timeoutMs: 1000 })).rejects.toThrow(/checksum/);
    expect(fs.existsSync(path.join(root, 'node_modules'))).toBe(false);
    await fetchRuntime(o, { fetch: (async () => new Response(bytes)) as typeof fetch, untar, timeoutMs: 1000 });
    expect(fs.existsSync(path.join(o.target, 'package.json'))).toBe(true);
    expect(fs.readdirSync(path.dirname(o.target))).toEqual(['codex-win32-x64']);
  });
});
