import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { afterEach, describe, expect, it } from 'vitest';
import type { LifecycleChecksResponse } from '../../contracts/api.ts';
import { answers, check, lifecycleRoutes, Supervisor, type LifecycleDeps } from '../../server/src/features/lifecycle/index.ts';
import { loadConfig, type ManagedServiceSpec } from '../../server/src/shared/config.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const timing = { startTimeoutMs: 15_000, pollMs: 100, backoffMs: 20, backoffMaxMs: 40, restartLimit: 2, minUptimeMs: 60_000 };
const supervisors: Supervisor[] = [];
afterEach(() => { for (const s of supervisors.splice(0)) s.stop(); });

function fakeService(name: string, code: string, port: number): ManagedServiceSpec {
  const file = path.join(tempDir('svc'), `${name}.mjs`);
  fs.writeFileSync(file, code);
  return { name, command: process.execPath, args: [file, String(port)], cwd: null, healthUrl: `http://127.0.0.1:${port}/` };
}

const SERVER = "import http from 'node:http';\nhttp.createServer((q, r) => r.end('ok')).listen(Number(process.argv[2]), '127.0.0.1');\n";

describe('the managed-service supervisor', () => {
  it('starts a service, waits for it to answer, and stops it with ERZA', async () => {
    const lines: string[] = [];
    const s = new Supervisor([fakeService('web', SERVER, 4592)], timing, (l) => lines.push(l));
    supervisors.push(s);
    await s.start();
    expect(s.states()).toEqual([{ name: 'web', state: 'up' }]);
    expect(await answers('http://127.0.0.1:4592/', 1_000)).toBe(true);
    s.stop();
    await waitFor(async () => !(await answers('http://127.0.0.1:4592/', 500)), 10_000);
    expect(lines.join('\n')).toMatch(/web is up/);
  });

  it('leaves alone a service that already answers', async () => {
    const started: string[] = [];
    const s = new Supervisor([fakeService('ext', SERVER, 4593)], timing, (l) => started.push(l), async () => true);
    supervisors.push(s);
    await s.start();
    expect(s.states()[0].state).toBe('external');
    expect(started[0]).toMatch(/already running/);
  });

  it('restarts a crashing service with a delay and gives up after the limit', async () => {
    const lines: string[] = [];
    const s = new Supervisor([fakeService('crash', 'process.exit(3);\n', 4594)], { ...timing, startTimeoutMs: 1_000 }, (l) => lines.push(l));
    supervisors.push(s);
    void s.start();
    await waitFor(async () => s.states()[0].state === 'gave-up', 20_000);
    expect(lines.filter((l) => /restarting in/.test(l))).toHaveLength(timing.restartLimit);
    expect(lines.at(-1)).toMatch(/stopped 3 times in a row \(last exit 3\)/);
  });
});

describe('a service that crashes after it started', () => {
  it('keeps counting failures until it has stayed up long enough', async () => {
    const lines: string[] = [];
    const code = "import http from 'node:http'; http.createServer((q, r) => r.end('ok')).listen(Number(process.argv[2]), '127.0.0.1'); setTimeout(() => { console.error('boom'); process.exit(4); }, 400);";
    const sup = new Supervisor([fakeService('flaky', code, 4595)], timing, (l) => lines.push(l));
    supervisors.push(sup);
    void sup.start();
    await waitFor(async () => sup.states()[0].state === 'gave-up', 30_000);
    expect(lines.join(' ')).toMatch(/said before it exited: boom/);
  });
});

describe('the lifecycle routes', () => {
  const deps = (over: Partial<LifecycleDeps> = {}): LifecycleDeps => ({
    config: loadConfig({ ACC_DATA_DIR: tempDir('data'), ACC_PORT: '4599' }),
    audit: () => {},
    bridge: { audit: () => ({ ok: true, rows: 0, firstBrokenSeq: null, problem: null, anchored: 'empty' }), scheduleProblems: () => [] },
    models: () => [],
    steps: () => ({ profile: false, project: true, models: false, chat: false }),
    running: () => [],
    checks: async () => [check('node', 'Node.js', 'pass', '26')],
    ...over,
  });
  // The bridge's own error mapping, as createApp sets it.
  const routes = (d: LifecycleDeps) => {
    const app = new Hono();
    app.onError((e, c) => c.json({ error: e.message }, (e instanceof HttpError ? e.status : 500) as ContentfulStatusCode));
    return app.route('/', lifecycleRoutes(d));
  };
  const post = (app: Hono, host: string, body: unknown = {}) =>
    app.request('/api/lifecycle/stop', { method: 'POST', headers: { host, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('stops on request from this computer, refusing while sessions run unless forced', async () => {
    const asked: string[] = [];
    const app = routes(deps({ running: () => [{ title: 'Fix login', status: 'running' }, { title: 'Docs', status: 'awaiting-approval' }], shutdown: (why) => asked.push(why) }));
    const refused = await post(app, '127.0.0.1:4599');
    expect(refused.status).toBe(409);
    expect((await refused.json() as { error: string }).error).toBe('2 chats are running: "Fix login", "Docs" (waiting for your approval). Stop them first, or confirm cancelling them (--force on the command line).');
    const forced = await post(app, '127.0.0.1:4599', { force: true });
    expect(forced.status).toBe(202);
    await new Promise((resolve) => setImmediate(resolve));
    expect(asked).toEqual(['stop requested']);
  });

  it('refuses a stop that comes through a remote host name', async () => {
    const app = routes(deps({ shutdown: () => { throw new Error('must not stop'); } }));
    expect((await post(app, 'box.tailnet.ts.net')).status).toBe(403);
  });

  it('is behind the bridge token, and serves checks with the getting-started steps', async () => {
    const t = makeApp();
    expect((await t.request('/api/lifecycle/stop', { method: 'POST', body: {}, token: null })).status).toBe(401);
    expect((await t.request('/api/lifecycle/stop', { method: 'POST', body: {} })).status).toBe(409);
    const app = routes(deps());
    const body = await (await app.request('/api/lifecycle/checks', { headers: { host: '127.0.0.1:4599' } })).json() as LifecycleChecksResponse;
    expect(body.checks.map((c) => c.id)).toEqual(['node']);
    expect(body.steps).toEqual({ profile: false, project: true, models: false, chat: false });
  });
});
