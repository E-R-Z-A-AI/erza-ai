import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { BrowserStreamEvent } from '../../contracts/browser.ts';
import { browserRoutes } from '../../server/src/features/browser/routes.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { BrowserStepRuns } from '../../server/src/features/browser/step-runs.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';

describe('a workflow step opens a saved profile only with the person approving it', () => {
  const PROFILE = { id: 'pr1', name: 'Bank', authority: ['bank.example'] };
  const run = (req: Record<string, unknown>) => {
    const started: unknown[][] = [];
    const page = { url: () => 'https://bank.example/', title: async () => 'Bank', goto: async () => null, waitForLoadState: async () => {}, frames: () => [], locator: () => ({ evaluate: async () => '' }) };
    const b = { id: 'b1', allowed: new Set(), refused: new Map(), authority: new Set(['bank.example']), tabs: new Map([['t1', { id: 't1', page, fills: new Map(), armedUntil: 0, secrets: [] }]]), active: 't1' };
    const sessions = { start: async (...a: unknown[]) => { started.push(a); return b; }, close: async () => {} } as never;
    const steps = new BrowserStepRuns({ config: loadConfig({}), sessions, actions: { record: async () => {} } as never, profiles: { byName: async () => PROFILE } as never });
    const result = steps.run({ projectId: 'p1', runId: 'r1', url: 'https://bank.example/', extract: 'text', screenshot: false, profile: 'Bank', ...req } as never, new AbortController().signal).catch((e: Error) => e);
    return { started, result };
  };

  it('parks before any browser starts, naming the profile and the sites it is signed in on', async () => {
    const r = run({});
    expect(await r.result).toMatchObject({ needs: { index: -1, summary: expect.stringContaining('saved profile "Bank", signed in on bank.example') } });
    expect(r.started).toEqual([]);
  });

  it('opens the profile once that exact question was approved; an approval for anything else does not count', async () => {
    const first = (await run({}).result) as { needs: { index: number; summary: string } };
    const ok = run({ approved: first.needs });
    await ok.result;
    expect(ok.started).toHaveLength(1);
    expect(ok.started[0]![3]).toBe('pr1');
    const other = run({ approved: { index: -1, summary: 'open the ERZA browser with your saved profile "Other"' } });
    expect(await other.result).toMatchObject({ needs: { index: -1 } });
    expect(other.started).toEqual([]);
    const action = run({ approved: { index: 0, summary: 'click something' } });
    expect(await action.result).toMatchObject({ needs: { index: -1 } });
    expect(action.started).toEqual([]);
  });

  it('a step with no profile asks nothing about one', async () => {
    const r = run({ profile: undefined });
    await r.result;
    expect(r.started).toHaveLength(1);
  });
});

describe('the live stream is for this computer unless remote watching is switched on', () => {
  const appFor = (env: Record<string, string>, b: LiveBrowser, view: unknown) => {
    const config = loadConfig({ ACC_STREAM_PING_MS: '20', ...env });
    const sessions = { get: () => b, view: async () => view, touch: () => {} } as unknown as BrowserSessions;
    const app = new Hono();
    app.onError((e, c) => c.body(null, (e as { status?: number }).status as 403 ?? 500));
    app.use('*', async (c, next) => { (c.set as (k: string, v: unknown) => void)(CREDENTIAL_KEY, { kind: 'browser' }); await next(); });
    app.route('/', browserRoutes({ config, sessions, log: {} as never, audit: () => {}, projectExists: () => true }));
    return app;
  };
  const REMOTE = { 'x-forwarded-for': '203.0.113.9' };
  const stream = async (env: Record<string, string>, o: { remote: boolean; handoff: boolean }) => {
    const b = { id: 'b1', status: 'open', watchers: new Set<(e: BrowserStreamEvent) => void>(), handoff: o.handoff ? {} : null, filling: false, tabs: new Map(), active: '', cast: null } as unknown as LiveBrowser;
    const view = { id: 'b1', mayControl: true, tabs: [{ id: 't1', url: 'https://x.example/a?token=1', title: '' }] };
    const frame = { type: 'frame', tabId: 't1', seq: 1, at: 0, width: 1, height: 1, jpeg: 'AAAA' } as const;
    const res = await appFor(env, b, view).request('/api/browser/sessions/b1/stream', { headers: o.remote ? REMOTE : {} });
    if (res.status !== 200) return { status: res.status, text: '' };
    setTimeout(() => { for (const w of b.watchers) { w(frame); w({ type: 'closed', reason: 'person' }); } }, 60);
    return { status: res.status, text: await res.text() };
  };

  it('a remote device is refused by default', async () => {
    expect((await stream({}, { remote: true, handoff: false })).status).toBe(403);
  });

  it('this computer watches as before', async () => {
    const r = await stream({}, { remote: false, handoff: false });
    expect(r.status).toBe(200);
    expect(r.text).toContain('"type":"frame"');
  });

  it('with the flag on a remote device watches without query strings, and gets no frame during a hand-off', async () => {
    const open = await stream({ ACC_BROWSER_REMOTE_WATCH: '1' }, { remote: true, handoff: false });
    expect(open.status).toBe(200);
    expect(open.text).toContain('"type":"frame"');
    expect(open.text).not.toContain('token=1');
    const handing = await stream({ ACC_BROWSER_REMOTE_WATCH: '1' }, { remote: true, handoff: true });
    expect(handing.text).not.toContain('"type":"frame"');
  });

  it('stopping a browser stays with the person at this computer', async () => {
    const app = appFor({ ACC_BROWSER_REMOTE_WATCH: '1' }, {} as LiveBrowser, {});
    expect((await app.request('/api/browser/sessions/b1', { method: 'DELETE', headers: REMOTE })).status).toBe(403);
  });
});

describe('expired saved profiles are swept at boot and then on the timer', () => {
  it('recover() sweeps profiles once and starts the sweeper', async () => {
    let swept = 0;
    const sessions = new BrowserSessions({
      config: loadConfig({ ACC_BROWSER_SWEEP_MS: '100' }), log: { unclosed: async () => [], sweep: async () => {} } as never, audit: () => {}, changed: () => {}, privateHosts: () => [],
      policy: async () => ({ refusal: null, refuse: () => null }), ask: () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: '' }) }),
      profiles: { sweep: async () => { swept++; return 0; } } as never,
    });
    await sessions.recover();
    expect(swept).toBe(1);
    await new Promise((r) => setTimeout(r, 250));
    expect(swept).toBeGreaterThanOrEqual(2);
    await sessions.stopAll();
  });
});
