import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function setup() {
  const config = loadConfig({ ACC_BROWSER_LAUNCH_TIMEOUT_MS: '1000' });
  const audits: string[] = [];
  const rows: string[] = [];
  const closed: string[] = [];
  const log = { append: async (_id: string, e: { outcome: string }) => { rows.push(e.outcome); }, closed: async (id: string) => { closed.push(id); }, sweep: async () => {} } as never;
  const sessions = new BrowserSessions({ config, log, audit: (n) => audits.push(n.detail ?? ''), changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask: () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: '' }) }) });
  const add = (over: Partial<LiveBrowser>) => {
    const dir = tempDir('browser-close');
    fs.writeFileSync(path.join(dir, 'Cookies'), 'x');
    const b = { id: 'b1', projectId: 'p1', owner: { kind: 'person', id: 'owner' }, status: 'open', control: new Controller('agent'), pending: null, watchers: new Set(), cast: null, proxy: null, pid: null, dir, expiresAt: new Date(Date.now() + 60_000).toISOString(), lastActive: Date.now(), context: { close: async () => {} }, ...over } as unknown as LiveBrowser;
    (sessions as unknown as { live: Map<string, LiveBrowser> }).live.set(b.id, b);
    return b;
  };
  return { sessions, add, audits, rows, closed };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('closing a browser always finishes (spec 44 review M5)', () => {
  it('a busy folder does not skip the close: the row closes, the audit says cleanup pending, and the next sweep deletes it', async () => {
    const { sessions, add, audits, rows, closed } = setup();
    const b = add({});
    const real = fs.rmSync;
    const busy = vi.spyOn(fs, 'rmSync').mockImplementation(() => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); });
    await sessions.close(b.id, 'person');
    expect(sessions.list()).toEqual([]);
    expect(closed).toEqual(['b1']);
    expect(audits.at(-1)).toMatch(/cleanup pending/);
    expect(rows.some((r) => r.startsWith('cleanup pending'))).toBe(true);
    expect(fs.existsSync(b.dir)).toBe(true);
    busy.mockImplementation(real);
    await sessions.sweep();
    expect(fs.existsSync(b.dir)).toBe(false);
  });

  it('the agent closing its browser gets a plain answer even when the folder is held (EPERM)', async () => {
    const { sessions, add } = setup();
    const b = add({ owner: { kind: 'session', id: 's1' }, control: new Controller('agent'), agentEpoch: 0, tabs: new Map(), notes: [], authority: new Set(), allowed: new Set() } as never);
    vi.spyOn(fs, 'rmSync').mockImplementation(() => { throw Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' }); });
    const actions = new BrowserActions({ config: loadConfig({}), sessions, log: { append: async () => {} } as never, audit: () => {} });
    await expect(actions.run(b, 'close', {})).resolves.toEqual({ text: 'The browser is closed.' });
  });

  it('a close that does not end cleanly kills the browser by its pid', async () => {
    const { sessions, add, audits } = setup();
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    await new Promise((r) => child.once('spawn', r));
    const b = add({ pid: child.pid!, context: { close: async () => { throw new Error('the browser hung'); } } as never });
    await sessions.close(b.id, 'agent');
    await expect.poll(() => alive(child.pid!)).toBe(false);
    expect(audits.at(-1)).toBe('b1: agent');
    expect(fs.existsSync(b.dir)).toBe(false);
  });
});

describe('limits that close a browser by themselves', () => {
  it('the sweep closes a browser nobody used or watched, and one past its lifetime; a watched one stays', async () => {
    const { sessions, add, closed } = setup();
    const idleMs = loadConfig({}).browserIdleMs;
    add({ id: 'idle', lastActive: Date.now() - idleMs - 1 });
    add({ id: 'old', expiresAt: new Date(Date.now() - 1).toISOString() });
    add({ id: 'watched', lastActive: Date.now() - idleMs - 1, watchers: new Set([() => {}]) } as never);
    await sessions.sweep();
    expect(closed.sort()).toEqual(['idle', 'old']);
    expect(sessions.list().map((b) => b.id)).toEqual(['watched']);
  });

  it('no browser starts while the feature is off, or when the project policy refuses the network', async () => {
    await expect(setup().sessions.start('p1', { kind: 'person', id: 'owner' })).rejects.toThrow(/switched off/);
    const config = loadConfig({ ACC_BROWSER_ENABLED: '1' });
    const log = { opened: async () => { throw new Error('a browser row was written'); } } as never;
    const ask = () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: '' }) });
    const denied = new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: "This project's policy denies the network tier.", refuse: () => null }), ask });
    await expect(denied.start('p1', { kind: 'person', id: 'owner' })).rejects.toThrow(/denies the network tier/);
    const broken = new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => { throw new Error('store offline'); }, ask });
    await expect(broken.start('p1', { kind: 'person', id: 'owner' })).rejects.toThrow(/policy could not be read/);
  });
});

describe('cleaning up after a restart (live test F7)', () => {
  it('a folder held by a scanner (EPERM) does not stop the others, and a later sweep deletes it', async () => {
    const config = loadConfig(isolatedEnv(tempDir('browser-recover')));
    const dirs = ['a', 'b', 'c'].map((n) => path.join(config.browserLiveDir, n));
    for (const d of dirs) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'Cookies'), 'x'); }
    const log = { unclosed: async () => [], closed: async () => {}, sweep: async () => {} } as never;
    const sessions = new BrowserSessions({ config, log, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask: () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: '' }) }) });
    const real = fs.rmSync;
    const held = vi.spyOn(fs, 'rmSync').mockImplementation((p, o) => { if (String(p) === dirs[1]) throw Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' }); return real(p, o); });
    await expect(sessions.recover()).resolves.toBe(0);
    expect(dirs.map((d) => fs.existsSync(d))).toEqual([false, true, false]);
    held.mockImplementation(real);
    await sessions.sweep();
    await sessions.stopAll();
    expect(fs.existsSync(dirs[1]!)).toBe(false);
  });
});
