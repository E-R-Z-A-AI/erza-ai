import os from 'node:os';
import { Hono, type Context } from 'hono';
import type { CheckResult, SandboxStatus, SetupLaunchResponse, SetupScreenResponse, SetupStateResponse, SetupRow } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { builtinExe, cliCommand } from '../../shared/cli-binary.ts';
import type { Config } from '../../shared/config.ts';
import { findOnPath, resolveExecutable } from '../../shared/executables.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import type { Store } from '../../shared/store.ts';
import { downloadOffer, fetchRuntime, type FetchDeps } from './download.ts';
import { installOffer, isInstaller } from './installers.ts';
import { commandLine } from './launch.ts';
import { foundElsewhere, searchDirs } from './locate.ts';
import { agentRows, computerRows, windowsBuild, type Probe } from './rows.ts';
import { opensItself, SetupStateFile } from './state.ts';

export interface SetupDeps {
  config: Config;
  store: Store;
  audit: Audit;
  checks: () => Promise<CheckResult[]>;
  sandbox: () => Promise<SandboxStatus>;
  projects: () => number;
  run: (command: string, args: string[]) => Promise<{ found: boolean; code: number | null; out: string }>;
  launch: (line: string) => void;
  // Re-reads the saved Path, so a program installed meanwhile is found without a restart.
  refreshPath: () => void;
  hint: (id: string) => string | null;
  // ERZA's own folder: a downloaded agent program goes into its node_modules, where the SDK looks.
  root: string;
  download: Omit<FetchDeps, 'timeoutMs'>;
}

interface Rows { computer: SetupRow[]; agents: SetupRow[]; winget: boolean; sandbox: SetupScreenResponse['sandbox']; at: number }

const SIGN_IN = { claude: ['auth', 'login'], codex: ['login'] };

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? '';

function signInLine(exe: string | null, args: string[]): string | null {
  if (!exe) return null;
  const { command, args: all } = cliCommand(exe, args);
  try { return commandLine([command, ...all]); } catch { return null; }
}

export function setupRoutes(deps: SetupDeps): Hono {
  const { config, audit } = deps;
  const file = new SetupStateFile(deps.store, config);
  // An install started from here, until a re-check finds its program.
  const pending = new Map<string, string>();
  let held: Promise<Rows> | null = null;
  let heldAt = 0;

  const probe = async (command: string, args: string[]): Promise<Probe> => {
    const p = await deps.run(command, args);
    return p.found && p.code === 0 ? { found: true, detail: firstLine(p.out) } : { found: false, detail: p.found ? `did not answer: ${firstLine(p.out)}` : 'not found' };
  };

  const compute = async (): Promise<Rows> => {
    const win = process.platform === 'win32';
    const pwsh = win ? findOnPath('pwsh') : null;
    const [checks, sandbox, winget, pwsh7] = await Promise.all([
      deps.checks(), deps.sandbox(),
      win ? probe('winget', ['--version']) : Promise.resolve({ found: false, detail: 'Windows only' }),
      pwsh ? probe(pwsh, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()']) : Promise.resolve({ found: false, detail: 'not found' }),
    ]);
    const wingetOn = config.setupWinget && winget.found;
    const offModes: Record<string, string> = { gemini: config.geminiMode, agy: config.agyMode, grok: config.grokMode };
    const inputs = {
      checks, sandbox, winget, pwsh7, wingetOn, hint: deps.hint, download: (id: string) => downloadOffer(deps.root, id, config.setupNpmRegistry), off: (id: string) => offModes[id] === 'off',
      windowsBuild: win ? windowsBuild(os.release()) : null, minWindowsBuild: config.setupMinWindowsBuild,
      signIn: {
        claude: signInLine(resolveExecutable(config.claudePath, 'claude') ?? builtinExe('claude'), SIGN_IN.claude),
        codex: signInLine(resolveExecutable(config.codexPath, 'codex') ?? builtinExe('codex'), SIGN_IN.codex),
      },
    };
    const dirs = searchDirs(config.setupSearchDirs);
    const signIn = (id: string, exe: string) => signInLine(exe, SIGN_IN[id as keyof typeof SIGN_IN]);
    const [computer, agents] = await Promise.all([computerRows(inputs), agentRows(inputs)].map((r) => foundElsewhere(r, dirs, deps.run, signIn)));
    const rows: Rows = {
      computer, agents, winget: wingetOn, at: Date.now(),
      sandbox: { available: computer.find((r) => r.id === 'isolation')?.state === 'pass', everySession: sandbox.mode === 'required' || sandbox.scope === 'all' },
    };
    for (const r of [...rows.computer, ...rows.agents]) {
      const command = pending.get(r.id);
      if (command && r.state === 'pass') {
        pending.delete(r.id);
        audit({ actor: 'person', area: 'setup', action: 'install found', detail: `${r.id}: ${command}`, outcome: 'found' });
      }
    }
    return rows;
  };

  const rows = (fresh: boolean): Promise<Rows> => {
    if (held && !fresh && Date.now() - heldAt <= config.toolchainCacheMs) return held;
    if (fresh) deps.refreshPath();
    heldAt = Date.now();
    held = compute();
    held.catch(() => { held = null; });
    return held;
  };

  // Only this computer's own page: not the phone, not the token file, not an agent; and the id alone, never a body.
  const fromHere = async (c: Context, what: string) => {
    if (!byPersonHere(c, config)) throw new HttpError(`${what} only on this computer, from the ERZA page.`, 403);
    if ((await c.req.text()) !== '') throw new HttpError('This request takes no body: the id in the address is all it needs.');
  };

  const app = new Hono();
  app.get('/api/setup', async (c) => {
    const head: SetupStateResponse = { state: file.current(), autoOpen: opensItself(file.saved(), deps.projects()) };
    if (c.req.query('only') === 'state') return c.json(head);
    const r = await rows(c.req.query('fresh') === '1');
    return c.json({ ...head, computer: r.computer, agents: r.agents, winget: r.winget, sandbox: r.sandbox, checkedAt: new Date(r.at).toISOString(), recheckMs: config.setupRecheckMs } satisfies SetupScreenResponse);
  });

  app.put('/api/setup', async (c) => c.json(file.change(await readBody(c))));

  app.post('/api/setup/install/', async (c) => {
    await fromHere(c, 'Setup installs a program');
    throw new HttpError('Name the program to install.');
  });

  app.post('/api/setup/install/:id', async (c) => {
    await fromHere(c, 'Setup installs a program');
    const id = c.req.param('id');
    if (!isInstaller(id)) throw new HttpError('Setup installs only the programs in its own list.');
    const command = installOffer(id, (await rows(false)).winget)?.command ?? null;
    if (!command) throw new HttpError('This program is installed from its own page; setup does not run an installer for it.', 409);
    deps.launch(command);
    pending.set(id, command);
    audit({ actor: 'person', area: 'setup', action: 'install started', detail: `${id}: ${command}`, outcome: 'started' });
    return c.json({ command } satisfies SetupLaunchResponse);
  });

  app.post('/api/setup/sign-in/:runtime', async (c) => {
    await fromHere(c, 'Signing in to an agent starts');
    const id = c.req.param('runtime');
    const agent = (await rows(false)).agents.find((r) => r.id === id);
    if (!agent) throw new HttpError('Setup signs in only to the agents it lists.');
    if (!agent.signIn) throw new HttpError(agent.state === 'pass' ? `${agent.label} is signed in already.` : `${agent.label} was not found on this computer.`, 409);
    deps.launch(agent.signIn);
    audit({ actor: 'person', area: 'setup', action: 'sign-in started', detail: `${id}: ${agent.signIn}`, outcome: 'started' });
    return c.json({ command: agent.signIn } satisfies SetupLaunchResponse);
  });

  app.post('/api/setup/download/:runtime', async (c) => {
    await fromHere(c, 'Setup downloads an agent program');
    const id = c.req.param('runtime');
    const agent = (await rows(false)).agents.find((r) => r.id === id);
    if (!agent) throw new HttpError('Setup downloads only the agents it lists.');
    const offer = downloadOffer(deps.root, id, config.setupNpmRegistry);
    if (!offer || !agent.download) throw new HttpError(`${agent.label} is already on this computer, or ERZA pins no copy of it to download.`, 409);
    const what = `${offer.package}@${offer.version} from ${offer.url}`;
    try { await fetchRuntime(offer, { ...deps.download, timeoutMs: config.setupDownloadTimeoutMs }); } catch (e) {
      audit({ actor: 'person', area: 'setup', action: 'download failed', detail: `${id}: ${what}: ${(e as Error).message}`, outcome: 'failed' });
      throw new HttpError(`${agent.label} could not be downloaded: ${(e as Error).message}`, 502);
    }
    held = null;
    audit({ actor: 'person', area: 'setup', action: 'agent downloaded', detail: `${id}: ${what} (${offer.integrity})`, outcome: 'installed' });
    return c.json({ command: what } satisfies SetupLaunchResponse);
  });

  app.post('/api/setup/reset', async (c) => {
    await fromHere(c, 'Setup is run again');
    const state = file.reset();
    audit({ actor: 'person', area: 'setup', action: 'setup run again', outcome: 'changed' });
    return c.json(state);
  });
  return app;
}
