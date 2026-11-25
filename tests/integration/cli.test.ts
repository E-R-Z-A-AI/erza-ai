import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MemoryResponse, ProjectsResponse, SessionsResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
const repo = (name: string) => { const r = plainRepo('cli', name); dirs.push(r); return r; };

const script = async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p1', model: 'scripted' });
  if (ctx.prompt.includes('explode')) throw new Error('scripted failure');
  if (ctx.prompt.includes('hang')) {
    await new Promise<void>((resolve) => { const t = setTimeout(resolve, 30_000); ctx.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }); });
    return;
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: `done: ${ctx.prompt}` });
};

let app: TestApp;
const env = { ...process.env };
const realFetch = globalThis.fetch;

beforeAll(() => {
  app = makeApp({}, [scriptedProvider('claude', script)]);
  Object.assign(process.env, { ACC_DATA_DIR: app.config.dataDir, ACC_CLI_POLL_MS: '50', ACC_PORT: '4599', ACC_HOST: '127.0.0.1' });
  vi.stubGlobal('fetch', viaApp);
});

// The CLI's own fetch is answered by the in-process app; it still sends its token from the data directory.
const fetchApp = (route: string, init?: RequestInit) => app.request(route, { method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined, token: (init?.headers as Record<string, string>)['x-acc-token'] });

const viaApp = (url: string, init?: RequestInit) => { const u = new URL(url); return Promise.resolve(fetchApp(u.pathname + u.search, init)); };

afterEach(() => { process.exitCode = undefined; });
afterAll(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = realFetch;
  process.env = env;
  for (const d of dirs) removeTree(d);
});

async function erza(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
  const error = vi.spyOn(console, 'error').mockImplementation((...a) => { err.push(a.join(' ')); });
  const saved = process.argv;
  process.argv = ['node', 'erza', ...argv];
  process.exitCode = undefined;
  try {
    vi.resetModules();
    await import('../../cli/main.ts');
    return { code: Number(process.exitCode ?? 0), out: out.join('\n'), err: err.join('\n') };
  } finally {
    process.argv = saved;
    log.mockRestore();
    error.mockRestore();
  }
}

const projectsOf = async () => (await app.json<ProjectsResponse>('/api/projects')).body.projects;
const sessionsOf = async () => (await app.json<SessionsResponse>('/api/sessions')).body.sessions;

describe('the command line against a running bridge', () => {
  it('exits 0 and prints help, status and an empty list', async () => {
    expect(await erza('help')).toMatchObject({ code: 0, out: expect.stringContaining('Exit codes') });
    expect(await erza()).toMatchObject({ code: 0 });
    expect((await erza('status')).code).toBe(0);
    expect(await erza('projects', 'list')).toMatchObject({ code: 0, out: 'No projects registered.' });
  });

  it('prints the inbox, empty or as lines, and as the API answer with --json', async () => {
    expect(await erza('inbox')).toMatchObject({ code: 0, out: 'Nothing is waiting for you.' });
    app.services.proposals.add([{ id: 'p-cli', kind: 'fact', text: 'Meetings are on Sundays', projectId: null, sessionId: 's', sessionTitle: 'Planning', source: 'rule', confidence: 1, createdAt: new Date().toISOString() }]);
    const listed = await erza('inbox');
    expect(listed.out).toContain('Meetings are on Sundays');
    expect(listed.out).toContain('Remember in the app (memory)');
    expect(JSON.parse((await erza('inbox', '--json')).out)).toEqual((await app.json('/api/inbox')).body);
    app.services.proposals.remove('p-cli');
  });

  it('exits 1 for an unknown command, a missing argument, a bad flag and an error from the bridge', async () => {
    expect((await erza('frobnicate')).code).toBe(1);
    expect(await erza('projects', 'add')).toMatchObject({ code: 1, err: expect.stringContaining('Missing folder path') });
    expect((await erza('projects', 'list', '--nope')).code).toBe(1);
    const missing = await erza('projects', 'add', path.join(tempDir('cli-none'), 'absent'));
    expect(missing.code).toBe(1);
    expect(missing.err.length).toBeGreaterThan(0);
  });

  it('prints the API response as is with --json', async () => {
    const root = repo('json-one');
    const added = await erza('projects', 'add', root, '--json');
    expect(added.code).toBe(0);
    const parsed = JSON.parse(added.out);
    expect(parsed.project.path).toBe(fs.realpathSync.native(root));
    const listed = JSON.parse((await erza('projects', 'list', '--json')).out);
    expect(listed).toEqual((await app.json<ProjectsResponse>('/api/projects')).body);
  });

  it('resolves a project by id or by name and refuses an unknown or ambiguous name', async () => {
    const a = repo('dup');
    const b = repo('dup');
    const u = repo('unique-one');
    await erza('projects', 'add', a);
    await erza('projects', 'add', b);
    await erza('projects', 'add', u);

    const list = await projectsOf();
    const dups = list.filter((p) => p.name === 'dup');
    expect(dups).toHaveLength(2);

    const ambiguous = await erza('sessions', 'list', '--project', 'dup');
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.err).toMatch(/matches several projects/);
    expect(ambiguous.err).toContain(dups[0].id);
    expect(ambiguous.err).toContain(dups[1].id);

    expect((await erza('sessions', 'list', '--project', dups[0].id)).code).toBe(0);
    expect((await erza('sessions', 'list', '--project', 'UNIQUE-ONE')).code).toBe(0);
    expect(await erza('sessions', 'list', '--project', 'ghost')).toMatchObject({ code: 1, err: expect.stringContaining("No project matches 'ghost'") });
    expect(await erza('sessions', 'start', '--prompt', 'x')).toMatchObject({ code: 1, err: expect.stringContaining('--project') });
  });

  it('takes the prompt from exactly one of --prompt and --prompt-file', async () => {
    const root = repo('prompts');
    await erza('projects', 'add', root);
    const both = await erza('sessions', 'start', '--project', 'prompts', '--prompt', 'a', '--prompt-file', 'b.txt');
    expect(both).toMatchObject({ code: 1, err: expect.stringContaining('exactly one') });
    expect((await erza('sessions', 'start', '--project', 'prompts')).code).toBe(1);
    expect(await erza('sessions', 'start', '--project', 'prompts', '--prompt-file', path.join(root, 'nope.txt'))).toMatchObject({ code: 1, err: expect.stringContaining('Cannot read the prompt file') });

    const file = path.join(tempDir('cli-prompt'), 'prompt.txt');
    fs.writeFileSync(file, 'from a file\nsecond line');
    const fromFile = await erza('sessions', 'start', '--project', 'prompts', '--prompt-file', file, '--wait');
    expect(fromFile.code).toBe(0);
    expect(fromFile.out).toContain('done: from a file\nsecond line');
    const inline = await erza('sessions', 'start', '--project', 'prompts', '--prompt', 'inline text', '--wait');
    expect(inline.out).toContain('done: inline text');
  });

  it('waits for the end: 0 when it passed, 3 when it failed, 4 when it was cancelled', async () => {
    const root = repo('waiting');
    await erza('projects', 'add', root);
    const passed = await erza('sessions', 'start', '--project', 'waiting', '--prompt', 'fine', '--wait');
    expect(passed).toMatchObject({ code: 0 });
    expect(passed.out).toContain('completed');

    const failed = await erza('sessions', 'start', '--project', 'waiting', '--prompt', 'explode', '--wait');
    expect(failed.code).toBe(3);
    expect(failed.out).toContain('scripted failure');

    const cancelling = erza('sessions', 'start', '--project', 'waiting', '--prompt', 'hang', '--wait');
    const running = await waitFor(async () => (await sessionsOf()).find((s) => s.title.includes('hang') && s.status === 'running'));
    await vi.waitFor(async () => expect((await erza('sessions', 'cancel', running.id)).out).toBe('Cancelling.'));
    expect((await cancelling).code).toBe(4);
  });

  it('starts without waiting and lists the session, then shows it', async () => {
    const root = repo('nowait');
    await erza('projects', 'add', root);
    const started = JSON.parse((await erza('sessions', 'start', '--project', 'nowait', '--prompt', 'later', '--json')).out) as { session: { id: string } };
    await waitFor(async () => (await sessionsOf()).find((s) => s.id === started.session.id && s.status === 'completed'));
    expect((await erza('sessions', 'list', '--project', 'nowait')).out).toContain(started.session.id);
    expect((await erza('sessions', 'show', started.session.id)).out).toContain('done: later');
    expect((await erza('sessions', 'show', 'ses_missing')).code).toBe(1);
    expect((await erza('sessions', 'show')).code).toBe(1);
  });

  it('says a search found little because the project is still being read by meaning', async () => {
    await erza('projects', 'add', repo('reading'));
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!new URL(url).pathname.endsWith('/knowledge/search')) return viaApp(url, init);
      return Response.json({ query: 'q', hits: [], total: 0, strategy: 'routing', fastPath: false, meaningPending: { done: 128, total: 233 } });
    });
    try {
      expect((await erza('knowledge', 'search', 'سؤال', '--project', 'reading')).out).toBe('No matches.\nStill reading this project by meaning — 128 of 233 done. Try again in a moment.');
    } finally { vi.stubGlobal('fetch', viaApp); }
  });

  it('remembers a note for a project and refuses an unknown kind', async () => {
    const root = repo('notes');
    await erza('projects', 'add', root);
    expect((await erza('memory', 'remember', 'Prefers tabs', '--kind', 'preference', '--project', 'notes')).code).toBe(0);
    expect((await erza('memory', 'remember', 'x', '--kind', 'rumour')).code).toBe(1);
    const proposed = (await app.json<MemoryResponse>('/api/memory')).body.proposed;
    expect(proposed).toMatchObject([{ text: 'Prefers tabs', kind: 'preference' }]);
  });
});

describe('the command line with no bridge to talk to', () => {
  it('exits 2 when there is no token, and when the bridge cannot be reached', async () => {
    const saved = process.env.ACC_DATA_DIR;
    process.env.ACC_DATA_DIR = tempDir('cli-empty');
    const noToken = await erza('status');
    expect(noToken).toMatchObject({ code: 2, err: expect.stringContaining('not running') });

    process.env.ACC_DATA_DIR = saved;
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    const unreachable = await erza('status');
    expect(unreachable).toMatchObject({ code: 2, err: expect.stringContaining('ERZA is not running at http://127.0.0.1:4599') });
    vi.stubGlobal('fetch', viaApp);
  });
});

describe('what the command line may import', () => {
  it('reaches only the server configuration, the token header, and the contracts', () => {
    const root = path.resolve(import.meta.dirname, '../../cli');
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
    const allowed = new Set([
      'server/src/shared/config.ts', 'server/src/shared/security.ts', 'server/src/shared/remote.ts', 'contracts/api.ts', 'contracts/desktop.ts',
      'server/src/load-env.ts', 'server/src/shared/process.ts', 'server/src/shared/open-browser.ts',
      // doctor, backup, restore and autostart must work while the bridge is stopped.
      'server/src/features/lifecycle/local.ts',
    ]);
    const outside = files(root).flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+'(\.[^']+)'/g)]
      .map((m) => path.relative(path.dirname(root), path.resolve(path.dirname(file), m[1])).split(path.sep).join('/'))
      .filter((target) => !target.startsWith('cli/') && !allowed.has(target))
      .map((target) => `${path.relative(root, file)} -> ${target}`));
    expect(outside).toEqual([]);
  });

  it('never reaches code that starts services, serves routes or writes server state', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/^(?:(?:import|export)\s+(?!type\b)[^;'"]*?from\s+|import\s+)'(\.[^']+)'/gm)) walk(path.resolve(path.dirname(file), m[1]));
    };
    walk(path.join(repoRoot, 'cli/main.ts'));
    const reached = [...seen].map((f) => path.relative(repoRoot, f).split(path.sep).join('/'));
    const forbidden = reached.filter((f) => /^server\/src\/(app|main)\.ts$|^server\/src\/shared\/store\.ts$|^server\/src\/features\/(?!lifecycle\/)|^server\/src\/features\/lifecycle\/(index|supervisor|routes|retention|browser)\.ts$/.test(f));
    expect(forbidden).toEqual([]);
    expect(reached).toContain('server/src/features/lifecycle/local.ts');
  });
});
