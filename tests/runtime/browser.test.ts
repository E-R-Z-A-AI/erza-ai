import { spawn, spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BrowserLog } from '../../server/src/features/browser/action-log.ts';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { changeControl } from '../../server/src/features/browser/handoff.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { overridden } from '../../server/src/features/browser/launch.ts';
import { Screencast } from '../../server/src/features/browser/stream.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// Chromium for real: ACC_BROWSER_CHANNEL picks it (msedge by default here, which every Windows has).
const CHANNEL = process.env.ACC_BROWSER_CHANNEL ?? 'msedge';
const SECRET = 'hunter2secret';
const TYPED = 'note to self, reach me at someone@example.com';

const PAGE = `<!doctype html><title>Test shop</title>
<a href="/next">Next page</a> <a href="/file.bin" download>Get file</a>
<button onclick="fetch('/clicked?b=one')">One</button><button onclick="fetch('/clicked?b=two')">Two</button>
<button id="late" disabled onclick="fetch('/clicked?b=late')">Late</button>
<form action="/search" method="get" role="search"><input type="search" name="q" aria-label="Search"><button>Search</button></form>
<form action="/pay" method="post"><input name="card" autocomplete="cc-number" aria-label="Card number"><button>Pay now</button></form>
<form action="/post" method="post"><textarea name="msg" aria-label="Message"></textarea><button>Send it</button></form>
<form action="/comment" method="post"><input name="c" aria-label="Comment"><button>Comment</button></form><button onclick="fetch('/clicked?b=loose')">Share</button><div role="tab" tabindex="0" onclick="fetch('/clicked?b=tab')">Go ahead</div>
<label>Password <input id="pw" type="password" name="pw"></label>
<script>document.getElementById('pw').value = '${SECRET}'; setTimeout(() => { document.getElementById('late').disabled = false; }, 1500);</script>`;

interface Site { port: number; hits: string[]; close: () => Promise<void> }
async function startSite(): Promise<Site> {
  const hits: string[] = [];
  const portOf = () => (server.address() as net.AddressInfo).port;
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    if (url.pathname === '/auto') return res.writeHead(200, { 'content-type': 'text/html' }).end('<form id="f" action="/sneak" method="post"><input name="a" value="1"></form><script>setTimeout(() => document.getElementById("f").submit(), 300)</script>');
    if (url.pathname === '/rtc') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<script>const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${url.searchParams.get('port')}' }] }); pc.createDataChannel('x'); pc.createOffer().then((o) => pc.setLocalDescription(o));</script>`);
    if (url.pathname === '/perm') return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>perm</title>');
    if (url.pathname === '/file.bin') return res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"' }).end('bytes');
    if (url.pathname === '/sso') return res.writeHead(302, { location: `http://localhost:${portOf()}/idp` }).end();
    if (url.pathname === '/idp') return res.writeHead(302, { location: `http://127.0.0.1:${portOf()}/cb` }).end();
    if (url.pathname === '/cb') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `session=${Math.random().toString(36).slice(2)}; Path=/` }).end('<title>back</title><button onclick="fetch(\'/clicked?b=archive\')">Archive</button>');
    if (url.pathname === '/idp2') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<form id="f" method="post" action="http://127.0.0.1:${portOf()}/cb2"></form><script>setTimeout(() => document.getElementById('f').submit(), 800)</script>`);
    if (url.pathname === '/cb2') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `token=${Math.random().toString(36).slice(2)}; Path=/` }).end('<title>posted back</title>');
    if (url.pathname === '/login') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=abc; Path=/' }).end('<title>signed in</title><a href="/">home</a> <a href="#" onclick="fetch(\'/clicked?b=fake\')">fake link</a> <a href="/next" onclick="fetch(\'/clicked?b=handler\')">handler link</a><button onclick="fetch(\'/clicked?b=account\')">Delete account</button>');
    res.writeHead(200, { 'content-type': 'text/html' }).end('<title>ok</title>ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  // localhost may resolve to ::1 first: the same site answers there, as a second host name for the tests.
  const v6 = http.createServer((q, r) => server.emit('request', q, r));
  await new Promise<void>((r) => { v6.once('error', () => r()); v6.listen(port, '::1', () => r()); });
  return { port, hits, close: () => new Promise((r) => { server.closeAllConnections(); v6.close(); server.close(() => r()); }) };
}

let site: Site;
const data = tempDir('browser-runtime');
const config = loadConfig({ ...isolatedEnv(data), ACC_BROWSER_ENABLED: '1', ACC_BROWSER_CHANNEL: CHANNEL, ACC_BROWSER_MAX_TABS: '3', ACC_BROWSER_MAX_SESSIONS: '3', ACC_BROWSER_MAX_TOTAL_SESSIONS: '4', ACC_BROWSER_ACTION_TIMEOUT_MS: '6000' });
const databases = new DatabaseProviders({ dataDir: data, databaseUrl: '', databaseMaxConnections: 2 });
const log = new BrowserLog(databases);
const audits: AuditNote[] = [];
const asks: string[] = [];
let answer: boolean | 'throw' = false;
let sessions: BrowserSessions;
let actions: BrowserActions;

beforeAll(async () => {
  site = await startSite();
  sessions = new BrowserSessions({
    config, log, audit: (n) => audits.push(n), changed: () => {},
    privateHosts: () => [`127.0.0.1:${site.port}`, `localhost:${site.port}`],
    policy: async () => ({ refusal: null, refuse: () => null }),
    ask: (owner, summary) => {
      asks.push(summary);
      if (owner.kind !== 'session') return { approvalId: null, decision: Promise.resolve({ allow: false, reason: 'nobody' }) };
      if (answer === 'throw') return { approvalId: 'x', decision: Promise.reject(new Error('approvals broke')) };
      return { approvalId: 'a1', decision: Promise.resolve({ allow: answer, reason: answer ? 'yes' : 'no' }) };
    },
  });
  actions = new BrowserActions({ config, sessions, log, audit: (n) => audits.push(n) });
});
afterEach(async () => { for (const b of sessions.list()) await sessions.close(b.id, 'agent'); answer = false; });
afterAll(async () => { await sessions.stopAll(); await site.close(); await databases.close().catch(() => {}); });

const home = () => `http://127.0.0.1:${site.port}/`;
let n = 0;
const agent = () => ({ kind: 'session' as const, id: `s${++n}` });
const refOf = (snap: string, role: string, name: string) => new RegExp(`${role} "${name}"[^\\n]*\\[ref=(\\w+)\\]`).exec(snap)?.[1];
const pageOf = (b: LiveBrowser) => b.tabs.get(b.active)!.page;
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
async function opened(): Promise<{ b: LiveBrowser; snap: string }> {
  const b = await sessions.start('p1', agent());
  await actions.run(b, 'navigate', { url: home() });
  return { b, snap: (await actions.run(b, 'snapshot', {})).text };
}

describe('the agent browser on a real Chromium', () => {
  it('AC-1: open, navigate and snapshot give fenced refs, and a click hits the right element', async () => {
    const { b, snap } = await opened();
    expect(snap).toMatch(/<untrusted/i);
    const two = refOf(snap, 'button', 'Two');
    expect(two).toBeTruthy();
    site.hits.length = 0;
    await actions.run(b, 'click', { ref: two });
    await settle();
    expect(site.hits).toContain('GET /clicked?b=two');
    expect(site.hits).not.toContain('GET /clicked?b=one');
    await sessions.close(b.id, 'agent');
  });

  it('AC-2: the browser runs sandboxed over a pipe, with its own folder under the live folder', async () => {
    const b = await sessions.start('p1', agent());
    expect(b.dir.startsWith(config.browserLiveDir)).toBe(true);
    expect(fs.existsSync(path.join(b.dir, 'Default', 'Preferences'))).toBe(true);
    const page = pageOf(b);
    await page.goto('chrome://version').catch(() => {});
    const line = await page.locator('#command_line').innerText().catch(() => '');
    expect(line).toContain('--proxy-server=http://127.0.0.1:');
    expect(line).not.toContain('--no-sandbox');
    expect(line).not.toContain('--remote-debugging-port');
    expect(line).toContain('--remote-debugging-pipe');
    expect(line.replaceAll('"', '')).toContain(`--user-data-dir=${b.dir}`);
    // Chromium sends localhost, 127/8 and link-local past a proxy unless told otherwise: the only bypass rule removes that.
    expect(line.match(/--proxy-bypass-list=(\S+)/)?.[1]).toBe('<-loopback>');
    await sessions.close(b.id, 'agent');
    expect(fs.existsSync(b.dir)).toBe(false);
  });

  it('AC-4/AC-5: a payment asks the person, and with no person (a workflow run) it is refused with nothing sent', async () => {
    const run = await sessions.start('p1', { kind: 'run', id: 'r1' });
    await actions.run(run, 'navigate', { url: home() });
    const snap = (await actions.run(run, 'snapshot', {})).text;
    site.hits.length = 0;
    await expect(actions.run(run, 'click', { ref: refOf(snap, 'button', 'Pay now') })).rejects.toThrow(/nobody to ask/);
    await settle();
    expect(site.hits.filter((h) => h.startsWith('POST'))).toEqual([]);
    await sessions.close(run.id, 'owner-ended');

    const { b, snap: s2 } = await opened();
    answer = false;
    asks.length = 0;
    await expect(actions.run(b, 'type', { ref: refOf(s2, 'textbox', 'Card number'), text: '4242424242424242' })).rejects.toThrow(/did not allow/);
    await expect(actions.run(b, 'click', { ref: refOf(s2, 'button', 'Pay now') })).rejects.toThrow(/did not allow/);
    expect(asks).toHaveLength(2);
    expect(asks.join(' ')).not.toContain('4242');
    await settle();
    expect(site.hits.filter((h) => h.startsWith('POST'))).toEqual([]);
    await sessions.close(b.id, 'agent');
  });

  it('AC-6: password values never reach a snapshot or an extract, and typing into the field is refused', async () => {
    const { b, snap } = await opened();
    expect(snap).not.toContain(SECRET);
    expect((await actions.run(b, 'extract', { what: 'text' })).text).not.toContain(SECRET);
    await expect(actions.run(b, 'type', { ref: refOf(snap, 'textbox', 'Password') ?? 'e999', text: 'x' })).rejects.toThrow(/password|no element/);
    await sessions.close(b.id, 'agent');
  });

  it('AC-7: the page cannot reach ERZA, metadata or the private network, and nothing local gets a connection', async () => {
    let hits = 0;
    const erza = http.createServer((_q, r) => r.end()).on('connection', () => { hits++; });
    const listening = await new Promise<boolean>((r) => { erza.once('error', () => r(false)); erza.listen(config.port, '127.0.0.1', () => r(true)); });
    const { b } = await opened();
    audits.length = 0;
    await pageOf(b).evaluate(async (urls) => { await Promise.all(urls.map((u) => fetch(u, { mode: 'no-cors' }).catch(() => null))); }, [`http://127.0.0.1:${config.port}/api/sessions`, 'http://169.254.169.254/latest/meta-data/', 'http://10.20.30.40/']);
    const refused = audits.filter((a) => a.action === 'browser connection refused').map((a) => a.detail ?? '');
    for (const host of ['127.0.0.1', '169.254.169.254', '10.20.30.40']) expect(refused.some((d) => d.endsWith(` · ${host}`)), host).toBe(true);
    expect((await actions.run(b, 'navigate', { url: 'http://169.254.169.254/' }).catch((e: Error) => ({ text: e.message }))).text).toMatch(/not let through to 169.254.169.254|ERR_/);
    if (listening) expect(hits).toBe(0);
    expect((await sessions.view(b, true)).refusals.map((r) => r.host)).toEqual(expect.arrayContaining(['169.254.169.254']));
    await sessions.close(b.id, 'agent');
    await new Promise<void>((r) => erza.close(() => r()));
  });

  it('AC-9: WebRTC sends no UDP packet past the proxy (and the check would see one without the guard)', async () => {
    const udp = dgram.createSocket('udp4');
    let packets = 0;
    udp.on('message', () => { packets++; });
    await new Promise<void>((r) => udp.bind(0, '127.0.0.1', () => r()));
    const port = udp.address().port;
    const bare = await chromium.launch({ channel: CHANNEL, headless: true });
    const control = await bare.newPage();
    await control.goto(`http://127.0.0.1:${site.port}/rtc?port=${port}`);
    await settle(2500);
    await bare.close();
    const leakSeen = packets > 0;
    packets = 0;
    const { b } = await opened();
    await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/rtc?port=${port}` });
    await settle(3000);
    expect(packets).toBe(0);
    expect(leakSeen, 'the unguarded browser should have sent a STUN packet, or this check proves nothing').toBe(true);
    udp.close();
    await sessions.close(b.id, 'agent');
  });

  it('AC-13: after the person signs in during a take-over, acting there asks, following a link does not, another site is unaffected', async () => {
    const { b } = await opened();
    await changeControl({ sessions, log, audit: () => {}, trackers: config.browserTrackerCookies }, b, { action: 'take', epoch: b.control.epoch });
    await expect(actions.run(b, 'snapshot', {})).rejects.toThrow(/person is using/);
    await pageOf(b).goto(`http://127.0.0.1:${site.port}/login`);
    await changeControl({ sessions, log, audit: () => {}, trackers: config.browserTrackerCookies }, b, { action: 'return', epoch: b.control.epoch });
    expect([...b.authority]).toContain('127.0.0.1');
    expect([...b.authority]).not.toContain('localhost');
    const first = await actions.run(b, 'snapshot', {});
    expect(first.text).toMatch(/handed it back/);
    asks.length = 0;
    answer = false;
    await expect(actions.run(b, 'click', { ref: refOf(first.text, 'button', 'Delete account') })).rejects.toThrow(/did not allow/);
    expect(asks[0]).toMatch(/signed in to 127\.0\.0\.1/);
    await expect(actions.run(b, 'click', { ref: refOf(first.text, 'link', 'fake link') })).rejects.toThrow(/did not allow/);
    await expect(actions.run(b, 'click', { ref: refOf(first.text, 'link', 'handler link') })).rejects.toThrow(/did not allow/);
    expect(asks).toHaveLength(3);
    site.hits.length = 0;
    await actions.run(b, 'click', { ref: refOf(first.text, 'link', 'home') });
    expect(asks).toHaveLength(3);
    expect(site.hits.filter((h) => h.startsWith('GET /clicked'))).toEqual([]);
    answer = true;
    await actions.run(b, 'navigate', { url: `http://localhost:${site.port}/` });
    expect(asks.pop()).toMatch(/Open localhost/);
    answer = false;
    const other = (await actions.run(b, 'snapshot', {})).text;
    await actions.run(b, 'click', { ref: refOf(other, 'button', 'One') });
    expect(asks).toHaveLength(3);
    await sessions.close(b.id, 'agent');
  });

  it('AC-15: a take-over during an action that has not dispatched yet stops it', async () => {
    const { b, snap } = await opened();
    await pageOf(b).reload();
    const fresh = (await actions.run(b, 'snapshot', {})).text;
    const late = refOf(fresh, 'button', 'Late') ?? refOf(snap, 'button', 'Late');
    site.hits.length = 0;
    const clicking = actions.run(b, 'click', { ref: late });
    await settle(300);
    await changeControl({ sessions, log, audit: () => {}, trackers: config.browserTrackerCookies }, b, { action: 'take', epoch: b.control.epoch });
    await expect(clicking).rejects.toThrow(/took over/);
    await settle(2000);
    expect(site.hits).not.toContain('GET /clicked?b=late');
    await sessions.close(b.id, 'person');
  });

  it('N1: a page that sends a form by itself is held and asked about; refused, nothing arrives', async () => {
    const b = await sessions.start('p1', agent());
    answer = false;
    asks.length = 0;
    site.hits.length = 0;
    await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/auto` });
    await settle(1500);
    expect(asks.some((a) => /sending a form/.test(a))).toBe(true);
    expect(site.hits).not.toContain('POST /sneak');
    await sessions.close(b.id, 'agent');
  });

  it('R4: typing personal data asks before it is typed', async () => {
    const { b, snap } = await opened();
    asks.length = 0;
    await expect(actions.run(b, 'type', { ref: refOf(snap, 'textbox', 'Comment'), text: TYPED })).rejects.toThrow(/did not allow/);
    expect(asks[0]).toMatch(/personal data/);
    expect(await pageOf(b).getByLabel('Comment').inputValue()).toBe('');
  });

  it('R5: sending a message the agent wrote asks; a search does not', async () => {
    const { b, snap } = await opened();
    answer = false;
    asks.length = 0;
    await actions.run(b, 'type', { ref: refOf(snap, 'textbox', 'Message'), text: 'Hello all' });
    await expect(actions.run(b, 'click', { ref: refOf(snap, 'button', 'Send it') })).rejects.toThrow(/did not allow/);
    await actions.run(b, 'type', { ref: refOf(snap, 'searchbox', 'Search'), text: 'shoes', submit: true });
    expect(asks).toHaveLength(1);
    await actions.run(b, 'navigate', { url: home() });
    const again = (await actions.run(b, 'snapshot', {})).text;
    await actions.run(b, 'type', { ref: refOf(again, 'textbox', 'Comment'), text: 'Nice shop' });
    await expect(actions.run(b, 'click', { ref: refOf(again, 'button', 'Comment') })).rejects.toThrow(/did not allow/);
    await expect(actions.run(b, 'click', { ref: refOf(again, 'button', 'Share') })).rejects.toThrow(/did not allow/);
    await expect(actions.run(b, 'click', { ref: refOf(again, 'tab', 'Go ahead') })).rejects.toThrow(/did not allow/);
    expect(site.hits.filter((h) => h.startsWith('POST /comment') || h.includes('b=loose') || h.includes('b=tab'))).toEqual([]);
    expect(asks).toHaveLength(4);
    await sessions.close(b.id, 'agent');
  });

  it('AC-16: a download is cancelled and the agent is told', async () => {
    const { b, snap } = await opened();
    await actions.run(b, 'click', { ref: refOf(snap, 'link', 'Get file') });
    await settle(1000);
    expect((await actions.run(b, 'tabs', {})).text).toMatch(/download was cancelled/);
    await sessions.close(b.id, 'agent');
  });

  it('AC-17: the session and tab limits hold', async () => {
    const open = [await sessions.start('p1', agent()), await sessions.start('p1', agent()), await sessions.start('p1', agent())];
    await expect(sessions.start('p1', agent())).rejects.toThrow(/most at once/);
    open.push(await sessions.start('p2', agent()));
    await expect(sessions.start('p3', agent())).rejects.toThrow(/across all projects/);
    const b = open[0]!;
    await actions.run(b, 'tabs', { action: 'open' });
    await actions.run(b, 'tabs', { action: 'open' });
    await expect(actions.run(b, 'tabs', { action: 'open' })).rejects.toThrow(/the most it may/);
    for (const x of open) await sessions.close(x.id, 'agent');
  });

  it('AC-20: geolocation and the camera are denied, and an outside app link starts nothing', async () => {
    const { b } = await opened();
    const page = pageOf(b);
    await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/perm` });
    const geo = await page.evaluate(() => new Promise<string>((r) => navigator.geolocation.getCurrentPosition(() => r('granted'), () => r('denied'), { timeout: 3000 })));
    const cam = await page.evaluate(() => navigator.mediaDevices?.getUserMedia({ video: true }).then(() => 'granted', () => 'denied') ?? 'denied');
    expect([geo, cam]).toEqual(['denied', 'denied']);
    await expect(actions.run(b, 'navigate', { url: 'ms-calculator:' })).rejects.toThrow(/never opened/);
    await page.evaluate(() => { location.href = 'ms-calculator:'; }).catch(() => {});
    await settle(1500);
    if (process.platform === 'win32') expect(spawnSync('tasklist', ['/FI', 'IMAGENAME eq CalculatorApp.exe'], { encoding: 'utf8' }).stdout).not.toContain('CalculatorApp.exe');
    await sessions.close(b.id, 'agent');
  });

  it('AC-22: an approval that fails is a refusal, and the action is not done', async () => {
    const { b, snap } = await opened();
    answer = 'throw';
    site.hits.length = 0;
    await expect(actions.run(b, 'click', { ref: refOf(snap, 'button', 'Pay now') })).rejects.toThrow(/did not allow/);
    await settle();
    expect(site.hits.filter((h) => h.startsWith('POST'))).toEqual([]);
    answer = false;
    await sessions.close(b.id, 'agent');
  });

  it('AC-14: the live picture follows input within the threshold', async () => {
    const { b } = await opened();
    const page = pageOf(b);
    await page.setContent('<div id="d" style="position:absolute;width:40px;height:40px;background:red"></div><script>addEventListener("mousemove", (e) => { d.style.left = e.clientX + "px"; d.style.top = e.clientY + "px"; })</script>');
    let waiting: (() => void) | null = null;
    b.watchers.add((e) => { if (e.type === 'frame' && waiting) { const w = waiting; waiting = null; w(); } });
    b.cast = new Screencast(config, b);
    await b.cast.follow();
    await settle(500);
    const samples: number[] = [];
    for (let i = 0; i < 30; i++) {
      const got = new Promise<void>((r) => { waiting = r; });
      const t = performance.now();
      await page.mouse.move(100 + i * 20, 200);
      await Promise.race([got, settle(1000)]);
      samples.push(performance.now() - t);
      await settle(40);
    }
    samples.sort((a, c) => a - c);
    expect(samples[15]).toBeLessThanOrEqual(150);
    await sessions.close(b.id, 'agent');
  });

  it('AC-19: no action row or audit row carries what was typed or a query string', async () => {
    const { b, snap } = await opened();
    answer = true;
    await actions.run(b, 'type', { ref: refOf(snap, 'searchbox', 'Search'), text: TYPED, submit: true });
    answer = false;
    await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/next?token=querysecret` });
    const rows = (await log.list(b.id, 0, 1000)).rows;
    const db = await databases.store('structured');
    const all = JSON.stringify(await db.query('SELECT * FROM browser_action')) + JSON.stringify(rows) + JSON.stringify(audits);
    for (const needle of [TYPED, 'someone@example.com', 'querysecret', SECRET]) expect(all).not.toContain(needle);
    await sessions.close(b.id, 'agent');
  });

  it('AC-18: after ERZA dies with a browser open, the next start leaves no browser, no folder, and marks the row recovered', async () => {
    const dir = tempDir('browser-crash');
    const child = spawn(process.execPath, [path.resolve(import.meta.dirname, 'fixtures/browser-crash.ts'), dir, CHANNEL], { stdio: ['ignore', 'pipe', 'inherit'] });
    const opened = await new Promise<{ id: string; pid: number | null; dir: string }>((resolve, reject) => {
      child.stdout!.on('data', (d: Buffer) => { try { resolve(JSON.parse(String(d).trim().split(/\r?\n/)[0]!)); } catch { /* partial line */ } });
      child.on('exit', () => reject(new Error('the fixture ended before opening a browser')));
    });
    expect(opened.pid).not.toBeNull();
    if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/PID', String(child.pid)]); else child.kill('SIGKILL');
    await settle(1500);
    const again = loadConfig({ ACC_DATA_DIR: dir, ACC_PORT: '4598', ACC_BROWSER_ENABLED: '1', ACC_BROWSER_CHANNEL: CHANNEL });
    const db = new DatabaseProviders({ dataDir: dir, databaseUrl: '', databaseMaxConnections: 2 });
    const relog = new BrowserLog(db);
    const recovered = new BrowserSessions({ config: again, log: relog, audit: () => {}, changed: () => {}, privateHosts: () => [], policy: async () => ({ refusal: null, refuse: () => null }), ask: () => ({ approvalId: null, decision: Promise.resolve({ allow: false, reason: 'no' }) }) });
    expect(await recovered.recover()).toBe(1);
    await settle(1000);
    const alive = (() => { try { process.kill(opened.pid!, 0); return true; } catch { return false; } })();
    expect(alive).toBe(false);
    expect(fs.existsSync(opened.dir)).toBe(false);
    const rows = await (await db.store('structured')).query<{ status: string; close_reason: string }>('SELECT status, close_reason FROM browser_session WHERE session_id = $1', [opened.id]);
    expect(rows).toEqual([{ status: 'closed', close_reason: 'recovered' }]);
    await db.close().catch(() => {});
  });

  it('a sign-in redirect through a site where the person is signed in marks the site it lands on as signed in; a plain session cookie does not', async () => {
    const b = await sessions.start('p1', agent());
    await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/cb` });
    expect([...b.authority]).not.toContain('127.0.0.1');
    await changeControl({ sessions, log, audit: () => {}, trackers: config.browserTrackerCookies }, b, { action: 'take', epoch: b.control.epoch });
    await pageOf(b).goto(`http://localhost:${site.port}/login`);
    await changeControl({ sessions, log, audit: () => {}, trackers: config.browserTrackerCookies }, b, { action: 'return', epoch: b.control.epoch });
    expect([...b.authority]).toContain('localhost');
    answer = true;
    const landed = await actions.run(b, 'navigate', { url: `http://127.0.0.1:${site.port}/sso` });
    answer = false;
    expect(landed.text).toMatch(/Signed in through the person's account on: [^\n]*127\.0\.0\.1/);
    asks.length = 0;
    const snap = (await actions.run(b, 'snapshot', {})).text;
    await expect(actions.run(b, 'click', { ref: refOf(snap, 'button', 'Archive') })).rejects.toThrow(/did not allow/);
    expect(asks[0]).toMatch(/signed in to 127.0.0.1/);
  });

  it('a browser whose traffic does not reach the proxy is refused before any page', async () => {
    const bare = await chromium.launchPersistentContext(tempDir('bare-profile'), { channel: CHANNEL, headless: true });
    try {
      expect(await overridden(bare, { host: 'x.erza-canary.invalid', token: 'proof' }, 5000)).toMatch(/does not send its traffic through ERZA/);
    } finally { await bare.close(); }
  });

  it('a sign-in page that posts back to another site after the action ended still marks that site signed in', async () => {
    const b = await sessions.start('p1', agent());
    const hand = { sessions, log, audit: () => {}, trackers: config.browserTrackerCookies };
    await changeControl(hand, b, { action: 'take', epoch: b.control.epoch });
    await pageOf(b).goto(`http://localhost:${site.port}/login`);
    await changeControl(hand, b, { action: 'return', epoch: b.control.epoch });
    answer = true;
    await actions.run(b, 'navigate', { url: `http://localhost:${site.port}/idp2` });
    expect([...b.authority]).not.toContain('127.0.0.1');
    await settle(2000);
    const next = await actions.run(b, 'snapshot', {});
    expect(next.text).toMatch(/Signed in through the person's account on: [^\n]*127\.0\.0\.1/);
    expect([...b.authority]).toContain('127.0.0.1');
  });

  it('an extension that starts after launch closes the session', async () => {
    const b = await sessions.start('p1', agent());
    audits.length = 0;
    (b.context as unknown as { emit: (e: string, w: unknown) => void }).emit('serviceworker', { url: () => 'chrome-extension://abcdef/background.js' });
    await settle(1500);
    expect(b.status).toBe('closed');
    expect(audits.some((a) => /an extension started/.test(a.detail ?? ''))).toBe(true);
    await expect(actions.run(b, 'snapshot', {})).rejects.toThrow();
  });

  it('opening a sign-in hand-off from a signed-in site to another site asks; refused, nothing is opened', async () => {
    const b = await sessions.start('p1', agent());
    const hand = { sessions, log, audit: () => {}, trackers: config.browserTrackerCookies };
    await changeControl(hand, b, { action: 'take', epoch: b.control.epoch });
    await pageOf(b).goto(`http://localhost:${site.port}/login`);
    await changeControl(hand, b, { action: 'return', epoch: b.control.epoch });
    asks.length = 0;
    site.hits.length = 0;
    await expect(actions.run(b, 'navigate', { url: `http://localhost:${site.port}/authorize?redirect_uri=${encodeURIComponent(`http://127.0.0.1:${site.port}/cb`)}` })).rejects.toThrow(/did not allow/);
    expect(asks[0]).toMatch(/hands the person's sign-in on localhost/);
    expect(site.hits.filter((h) => h.startsWith('GET /authorize'))).toEqual([]);
  });
});
