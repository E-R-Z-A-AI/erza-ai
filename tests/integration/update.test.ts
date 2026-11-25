import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { describe, expect, it } from 'vitest';
import type { UpdateProgress, VersionStatus } from '../../contracts/api.ts';
import { busyMessage, check, lifecycleRoutes, ShellRelease, Updater, type ActiveSession, type LifecycleDeps, type UpdateDeps } from '../../server/src/features/lifecycle/index.ts';
import type { AppRelease, ServerToShell } from '../../contracts/desktop.ts';
import type { HelperPlan } from '../../server/src/features/lifecycle/restart-helper.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import type { ProcessResult } from '../../server/src/shared/process.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const HOST = '127.0.0.1:4598';
const ok = (stdout = ''): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout, stderr: '', durationMs: 1, truncated: false });
const status = (over: Partial<VersionStatus> = {}): VersionStatus => ({
  state: 'newer', summary: 'A newer ERZA is in its folder: 1 change', running: { git: true, commit: 'a', subject: 's', dirty: false, startedAt: '', build: null },
  disk: { commit: 'b', dirty: false }, commits: { count: 1, shown: [{ hash: 'b', subject: 'Visible change' }] }, changes: [{ kind: 'commits', text: '1 new commit since ERZA started' }],
  dependencies: 'same', checkedAt: '', note: null, lastRestart: null, ...over,
});

function setup(o: { status?: VersionStatus; run?: (args: string[]) => ProcessResult; active?: ActiveSession[]; shell?: UpdateDeps['shell'] } = {}) {
  const data = tempDir('upd-data');
  const web = tempDir('upd-web');
  fs.writeFileSync(path.join(web, 'index.html'), 'old page');
  const config = loadConfig({ ACC_DATA_DIR: data, ACC_PORT: '4598', ACC_WEB_DIST: web, ACC_BACKUP_DIR: tempDir('upd-backups'), ACC_SERVICE_HEALTH_POLL_MS: '10' });
  const order: string[] = [];
  const helpers: HelperPlan[] = [];
  const shutdowns: string[] = [];
  const audits: string[] = [];
  let active = o.active ?? [];
  const updater = new Updater({
    config, root: tempDir('upd-root'), audit: (r) => audits.push(`${r.action}: ${r.outcome}`),
    status: async () => o.status ?? status(),
    shutdown: (why) => { order.push('shutdown'); shutdowns.push(why); },
    busy: () => busyMessage(active),
    backup: () => { order.push('backup'); return path.join(data, '..', 'backup'); },
    run: async (_cmd, args) => {
      const step = args.includes('--check') ? 'check' : 'build';
      order.push(step);
      if (step === 'build') fs.writeFileSync(path.join(args[args.indexOf('--outDir') + 1], 'index.html'), 'new page');
      return o.run?.(args) ?? ok(step === 'check' ? 'ERZA starts.' : '');
    },
    helper: (plan) => { order.push('helper'); helpers.push(plan); },
    shell: o.shell,
  });
  const deps: LifecycleDeps = {
    config, audit: (r) => audits.push(`${r.action}: ${r.outcome}`), bridge: { audit: () => ({ ok: true, rows: 0, firstBrokenSeq: null, problem: null, anchored: 'empty' }), scheduleProblems: () => [] },
    models: () => [], steps: () => ({ profile: false, project: true, models: false, chat: false }), running: () => active,
    checks: async () => [check('node', 'Node.js', 'pass', '26')], shutdown: () => {}, version: { status: async () => o.status ?? status() }, updater,
  };
  const app = new Hono();
  app.onError((e, c) => c.json({ error: e.message }, (e instanceof HttpError ? e.status : 500) as ContentfulStatusCode));
  app.route('/', lifecycleRoutes(deps));
  const post = (route: string, body: unknown = {}, host = HOST) => app.request(route, { method: 'POST', headers: { host, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const progress = async () => (await (await app.request('/api/lifecycle/update', { headers: { host: HOST } })).json()) as UpdateProgress;
  const settled = () => waitFor(async () => { const p = await progress(); return p.outcome !== 'running' && p; }, 10_000);
  return { config, web, order, helpers, shutdowns, audits, app, post, progress, settled, setActive: (a: ActiveSession[]) => { active = a; } };
}

describe('update and restart', () => {
  it('reports the running version against the folder', async () => {
    const t = setup();
    const body = await (await t.app.request('/api/lifecycle/version', { headers: { host: HOST } })).json() as VersionStatus;
    expect(body.commits.shown[0].subject).toBe('Visible change');
  });

  it('backs up, builds, checks, then hands over to the helper before stopping, and logs every step', async () => {
    const t = setup();
    const r = await t.post('/api/lifecycle/update');
    expect(r.status).toBe(202);
    const done = await t.settled();
    expect(done.outcome).toBe('restarting');
    expect(done.steps.map((s) => `${s.id}:${s.state}`)).toEqual(['backup:done', 'build:done', 'check:done', 'restart:done']);
    await waitFor(async () => t.shutdowns.length > 0, 5_000);
    expect(t.order).toEqual(['backup', 'build', 'check', 'helper', 'shutdown']);
    expect(t.helpers[0]).toMatchObject({ kind: 'update', port: 4598, output: t.config.updateOutputLog });
    expect(fs.readFileSync(path.join(t.web, 'index.html'), 'utf8')).toBe('new page');
    const log = fs.readFileSync(t.config.updateLog, 'utf8');
    for (const label of ['Back up the data folder:', 'Build the page:', 'Check that the new code starts: ERZA starts.', 'Stop and start again:']) expect(log).toContain(label);
    expect(t.audits).toContain('update restart: allowed');
  });

  it('leaves the running ERZA and its page untouched when the new code does not start', async () => {
    const t = setup({ run: (args) => (args.includes('--check') ? { ...ok(), exitCode: 1, stderr: 'SyntaxError: Unexpected token\n    at afterLoad (node:internal/modules/esm/loader:509:29)' } : ok()) });
    await t.post('/api/lifecycle/update');
    const done = await t.settled();
    expect(done.outcome).toBe('failed');
    expect(done.error).toBe('The new code does not start:\nSyntaxError: Unexpected token');
    expect(done.steps.find((s) => s.id === 'restart')?.state).toBe('waiting');
    expect(t.order).toEqual(['backup', 'build', 'check']);
    expect(fs.readFileSync(path.join(t.web, 'index.html'), 'utf8')).toBe('old page');
    expect(fs.readFileSync(t.config.updateLog, 'utf8')).toMatch(/FAILED: The new code does not start/);
  });

  it('restarts with only the check and the restart', async () => {
    const t = setup();
    expect((await t.post('/api/lifecycle/restart')).status).toBe(202);
    const done = await t.settled();
    expect(done.steps.map((s) => s.id)).toEqual(['check', 'restart']);
    expect(t.order.slice(0, 2)).toEqual(['check', 'helper']);
  });

  it('refuses while a session runs or an approval waits, naming them, unless confirmed', async () => {
    const t = setup({ active: [{ title: 'Fix login', status: 'awaiting-approval' }] });
    const refused = await t.post('/api/lifecycle/restart');
    expect(refused.status).toBe(409);
    expect((await refused.json() as { error: string }).error).toBe('1 chat is running: "Fix login" (waiting for your approval). Stop it first, or confirm cancelling it (--force on the command line).');
    expect(t.order).toEqual([]);
    expect(t.audits).toContain('restart refused: denied');
    expect((await t.post('/api/lifecycle/restart', { force: true })).status).toBe(202);
    expect((await t.settled()).outcome).toBe('restarting');
  });

  it('does not restart when a session started while the update ran', async () => {
    const t = setup({ run: (args) => { if (args.includes('--check')) t.setActive([{ title: 'Late', status: 'running' }]); return ok(); } });
    await t.post('/api/lifecycle/update');
    const done = await t.settled();
    expect(done.outcome).toBe('failed');
    expect(done.error).toMatch(/nothing was restarted[\s\S]*"Late"/);
    expect(t.helpers).toEqual([]);
    expect(fs.readFileSync(path.join(t.web, 'index.html'), 'utf8')).toBe('old page');
  });

  it('stops before anything when dependencies changed, and says npm install is needed', async () => {
    const t = setup({ status: status({ dependencies: 'changed' }) });
    const r = await t.post('/api/lifecycle/update');
    expect(r.status).toBe(409);
    expect((await r.json() as { error: string }).error).toMatch(/Run npm install in .* first/);
    expect(t.order).toEqual([]);
  });

  it('does nothing when the folder holds the code that runs', async () => {
    const t = setup({ status: status({ state: 'same', changes: [] }) });
    const r = await t.post('/api/lifecycle/update');
    expect(r.status).toBe(200);
    expect((await r.json() as UpdateProgress).outcome).toBe('nothing');
    expect(t.order).toEqual([]);
  });

  it('is refused through a remote host name, even with full remote access', async () => {
    const t = setup();
    for (const route of ['/api/lifecycle/update', '/api/lifecycle/restart']) expect((await t.post(route, {}, 'box.tailnet.ts.net')).status).toBe(403);
    expect(t.order).toEqual([]);
  });

  it('is behind the bridge token, and refused by a bridge that cannot restart itself', async () => {
    const t = makeApp();
    expect((await t.request('/api/lifecycle/update', { method: 'POST', body: {}, token: null })).status).toBe(401);
    expect((await t.request('/api/lifecycle/update', { method: 'POST', body: {} })).status).toBe(409);
    expect((await t.request('/api/lifecycle/restart', { method: 'POST', body: {} })).status).toBe(409);
    expect((await t.request('/api/lifecycle/version')).status).toBe(404);
  });

  describe('in the installed app', () => {
    const release = (over: Partial<AppRelease> = {}): AppRelease => ({ version: '1.0.0', signature: 'trusted', newer: { version: '1.1.0', releaseDate: '2026-11-23T00:00:00.000Z', download: 'https://example.invalid/ERZA-Setup-1.1.0.exe' }, checkedAt: '2026-11-23T00:00:00.000Z', problem: null, ...over });
    function installed(r: AppRelease, answer: (m: ServerToShell, shell: ShellRelease) => void) {
      const sent: ServerToShell[] = [];
      const shell: ShellRelease = new ShellRelease((m) => { sent.push(m); answer(m, shell); });
      shell.receive({ type: 'release', release: r });
      return { sent, shell };
    }

    it('backs up, lets the app download and check the installer, then leaves the restart to it: nothing is built here', async () => {
      const { sent, shell } = installed(release(), (m, s) => { if (m.type === 'install-update') setImmediate(() => s.receive({ type: 'update-ready' })); });
      const t = setup({ status: shell.overlay(status()), shell });
      expect((await t.post('/api/lifecycle/update')).status).toBe(202);
      const done = await t.settled();
      expect(done.outcome).toBe('restarting');
      expect(done.steps.map((s) => `${s.id}:${s.state}`)).toEqual(['backup:done', 'download:done', 'restart:done']);
      expect(t.order).toEqual(['backup']);
      expect(sent).toEqual([{ type: 'install-update', backup: path.join(t.config.dataDir, '..', 'backup') }]);
      expect(t.shutdowns).toEqual([]);
    });

    it('keeps the running version when the installer fails its checks, and says why', async () => {
      const { shell } = installed(release(), (m, s) => { if (m.type === 'install-update') setImmediate(() => s.receive({ type: 'update-failed', error: 'The installer\'s SHA-512 does not match the update feed.' })); });
      const t = setup({ status: shell.overlay(status()), shell });
      await t.post('/api/lifecycle/update');
      const done = await t.settled();
      expect(done.outcome).toBe('failed');
      expect(done.error).toContain('SHA-512');
      expect(t.helpers).toEqual([]);
    });

    it('an unsigned build refuses to update itself, before any backup', async () => {
      const { shell } = installed(release({ signature: 'none', problem: 'This build of ERZA is not signed, so it does not update itself.' }), () => {});
      const t = setup({ status: shell.overlay(status()), shell });
      const r = await t.post('/api/lifecycle/update');
      expect(r.status).toBe(409);
      expect(((await r.json()) as { error: string }).error).toContain('not signed');
      expect(t.order).toEqual([]);
    });

    it('shows the release in place of the folder comparison', () => {
      const { shell } = installed(release(), () => {});
      const v = shell.overlay(status());
      expect(v).toMatchObject({ state: 'newer', commits: { count: 0 }, release: { version: '1.0.0', newer: { version: '1.1.0' } } });
      expect(v.summary).toContain('1.1.0');
      shell.receive({ type: 'release', release: release({ newer: null }) });
      expect(shell.overlay(status()).state).toBe('same');
    });
  });
});
