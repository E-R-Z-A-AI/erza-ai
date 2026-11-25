import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BrowserStreamEvent } from '../../contracts/browser.ts';
import { FIXED_ARGS, launchOptions, PREFERENCES } from '../../server/src/features/browser/launch.ts';
import { checkedEvents, latestOnly } from '../../server/src/features/browser/stream.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isProtected } from '../../server/src/features/sessions/protected.ts';
import { sandboxDenyPaths } from '../../server/src/features/sandbox/policy.ts';

const proxy = { server: 'http://127.0.0.1:1234', username: 'u', password: 'p' };
const FEATURE = path.resolve(import.meta.dirname, '../../server/src/features/browser');

describe('launching the agent browser (AC-2, AC-11)', () => {
  it('always sandboxed, headless, through its proxy with loopback forced through it, and nothing from settings in the flags', () => {
    for (const env of [{}, { ACC_BROWSER_CHANNEL: 'msedge', ACC_BROWSER_VIEWPORT: '1024x700' }, { ACC_BROWSER_CHANNEL: 'chrome', ACC_BROWSER_BINARIES_DIR: 'D:/elsewhere' }]) {
      const o = launchOptions(loadConfig(env), proxy);
      expect(o).toMatchObject({ headless: true, chromiumSandbox: true, acceptDownloads: false, serviceWorkers: 'block', permissions: [], proxy: { ...proxy, bypass: '<-loopback>' } });
      expect(o.args).toEqual([...FIXED_ARGS]);
      expect(o).not.toHaveProperty('executablePath');
      expect(o).not.toHaveProperty('ignoreDefaultArgs');
    }
    for (const bad of ['--no-sandbox', '--remote-debugging-port', '--user-data-dir', '--disable-web-security', '--proxy', '--load-extension']) expect(FIXED_ARGS.some((a) => a.startsWith(bad))).toBe(false);
    expect(FIXED_ARGS).toContain('--disable-quic');
    expect(PREFERENCES.webrtc.ip_handling_policy).toBe('disable_non_proxied_udp');
  });

  it('a download is kept only inside the session folder it is given', () => {
    const kept = launchOptions(loadConfig({}), proxy, { downloadsDir: 'D:/data/browser/live/x/downloads' });
    expect(kept).toMatchObject({ acceptDownloads: true, downloadsPath: 'D:/data/browser/live/x/downloads', chromiumSandbox: true });
    expect(kept.args).toEqual([...FIXED_ARGS]);
  });

  it('only boot.ts launches, into the folder sessions.ts builds from the live folder and a random id', () => {
    const callers = fs.readdirSync(FEATURE).filter((f) => f.endsWith('.ts') && f !== 'launch.ts' && /\blaunch\(/.test(fs.readFileSync(path.join(FEATURE, f), 'utf8')));
    expect(callers).toEqual(['boot.ts']);
    expect(fs.readFileSync(path.join(FEATURE, 'boot.ts'), 'utf8')).toMatch(/launch\(c, b\.dir, b\.proxy, /);
    const src = fs.readFileSync(path.join(FEATURE, 'sessions.ts'), 'utf8');
    expect(src).toContain('dir: path.join(c.browserLiveDir, id)');
    expect(src).toMatch(/const id = randomUUID\(\);/);
  });
});

describe('the live profiles on disk', () => {
  it('are a protected path by name and on the sandbox deny list', () => {
    const c = loadConfig({ ACC_DATA_DIR: 'D:/app-data' });
    expect(c.protectedPaths).toContain(c.browserLiveDir);
    expect(isProtected(path.join(c.browserLiveDir, 'abc', 'Default', 'Cookies'), 'D:/some-project', c.protectedPaths)).toBe(true);
    expect(sandboxDenyPaths({ dataDir: c.dataDir, appRoot: 'D:/app', secrets: [], extra: [...c.agentSandboxDenyPaths, c.browserLiveDir] })).toContain(c.browserLiveDir);
  });
});

describe('the live picture and the person input', () => {
  it('a slow viewer gets every state but only the newest frame', async () => {
    const got: BrowserStreamEvent[] = [];
    let release: () => void = () => {};
    const send = latestOnly(async (e) => { got.push(e); await new Promise<void>((r) => { release = r; }); });
    const frame = (seq: number): BrowserStreamEvent => ({ type: 'frame', tabId: 't1', seq, at: 0, width: 1, height: 1, jpeg: '' });
    send(frame(1));
    send(frame(2));
    send(frame(3));
    send({ type: 'closed', reason: 'person' });
    for (let i = 0; i < 4; i++) { release(); await new Promise((r) => setTimeout(r, 0)); }
    expect(got.map((e) => (e.type === 'frame' ? e.seq : e.type))).toEqual([1, 'closed', 3]);
  });

  it('refuses more events than the limit, points outside the page and unknown events', () => {
    const c = loadConfig({ ACC_BROWSER_INPUT_MAX_EVENTS: '2' });
    expect(() => checkedEvents(c, [{ t: 'move', x: 1, y: 1 }, { t: 'move', x: 1, y: 1 }, { t: 'move', x: 1, y: 1 }])).toThrow(expect.objectContaining({ status: 413 }));
    expect(() => checkedEvents(c, [{ t: 'move', x: 5000, y: 1 }])).toThrow(/inside the page/);
    expect(() => checkedEvents(c, [{ t: 'eval', code: 'x' }])).toThrow(/Unknown/);
    expect(checkedEvents(c, [{ t: 'text', text: 'مرحبا' }, { t: 'key', phase: 'down', key: 'Enter', code: 'Enter', mods: 0 }])).toHaveLength(2);
  });
});
