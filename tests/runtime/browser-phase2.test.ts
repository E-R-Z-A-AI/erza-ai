import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserStreamEvent } from '../../contracts/browser.ts';
import { BrowserLog } from '../../server/src/features/browser/action-log.ts';
import { BrowserActions } from '../../server/src/features/browser/actions.ts';
import { BrowserProfiles } from '../../server/src/features/browser/profiles.ts';
import { SavedRows } from '../../server/src/features/browser/saved-rows.ts';
import { BrowserSessions, type LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { BrowserSignIns } from '../../server/src/features/browser/signins.ts';
import type { SiteRules } from '../../server/src/features/browser/site-rules.ts';
import { BrowserStepRuns } from '../../server/src/features/browser/step-runs.ts';
import { Screencast } from '../../server/src/features/browser/stream.ts';
import { VaultActions } from '../../server/src/features/browser/vault-actions.ts';
import { DiskFileStore } from '../../server/src/features/files/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { Store } from '../../server/src/shared/store.ts';
import { KeyVault, passphraseRun } from '../../server/src/shared/vault.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// A real Edge (or the channel ACC_BROWSER_CHANNEL names), as in browser.test.ts.
const CHANNEL = process.env.ACC_BROWSER_CHANNEL ?? 'msedge';
const COOKIE = `c${Date.now().toString(36)}secretcookie`;
const USER = 'noor@example.com';
const PASS = 'Pw-0f-the-person-42';

const PAGE = `<!doctype html><title>Shop</title>
<a href="/small.txt" download>Small file</a> <a href="/big.txt" download>Big file</a>
<form action="/search" method="get" role="search"><input type="search" name="q" aria-label="Search"><button>Search</button></form>
<form action="/pay" method="post"><input name="card" autocomplete="cc-number" aria-label="Card number"><button>Pay now</button></form>`;
const LOGIN = '<!doctype html><title>Sign in</title><form method="post" action="/session"><input type="email" name="u" aria-label="Email"><input type="password" name="p" aria-label="Password"><button>Sign in</button></form>';

interface Site { port: number; hits: string[]; close: () => Promise<void> }
async function startSite(): Promise<Site> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    if (url.pathname === '/login') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `sid=${COOKIE}; Path=/; HttpOnly` }).end('<title>signed in</title>');
    if (url.pathname === '/who') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>who</title><p>${(req.headers.cookie ?? '').includes(COOKIE) ? 'known' : 'stranger'}</p>`);
    if (url.pathname === '/small.txt') return res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="small.txt"' }).end('hello from the site');
    if (url.pathname === '/big.txt') return res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="big.txt"' }).end('x'.repeat(5000));
    if (url.pathname === '/signin') return res.writeHead(200, { 'content-type': 'text/html' }).end(LOGIN);
    res.writeHead(200, { 'content-type': 'text/html' }).end('<title>ok</title>ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as net.AddressInfo).port, hits, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

let site: Site;
const data = tempDir('browser-phase2');
const config = loadConfig({ ...isolatedEnv(data), ACC_BROWSER_ENABLED: '1', ACC_BROWSER_CHANNEL: CHANNEL, ACC_BROWSER_VAULT_SIGNIN: '1', ACC_VAULT_PASSPHRASE: 'test-passphrase', ACC_BROWSER_DOWNLOAD_MAX_BYTES: '2000', ACC_BROWSER_ACTION_TIMEOUT_MS: '6000' });
const databases = new DatabaseProviders({ dataDir: data, databaseUrl: '', databaseMaxConnections: 2 });
const store = new Store(data);
const vault = (file: string) => new KeyVault(config, store, passphraseRun('test-passphrase'), 'linux', file);
const audits: AuditNote[] = [];
const audit = (n: AuditNote) => { audits.push(n); };
const log = new BrowserLog(databases);
const rows = new SavedRows(databases);
const profiles = new BrowserProfiles({ config, rows, vault: vault('browser-profile-keys.json'), audit });
const signIns = new BrowserSignIns({ config, rows, vault: vault('browser-signin-keys.json'), audit });
const files = { store: new DiskFileStore({ databases, dir: path.join(data, 'files'), limits: { maxBytes: config.filesMaxBytes, maxTotalBytes: config.filesMaxTotalBytes, maxPerRun: config.filesMaxPerRun, retentionHours: 1, sweepMinutes: 60, types: config.filesTypes } }), scope: { kind: 'personal', id: 'me' } as never };
let rules: SiteRules = { allow: [], never: [] };
let answer = true;
const asks: string[] = [];
let sessions: BrowserSessions;
let actions: BrowserActions;
let steps: BrowserStepRuns;

beforeAll(async () => {
  site = await startSite();
  sessions = new BrowserSessions({
    config, log, audit, changed: () => {}, profiles, files: () => files, sites: async () => rules,
    privateHosts: () => [`127.0.0.1:${site.port}`, `localhost:${site.port}`],
    policy: async () => ({ refusal: null, refuse: () => null }),
    ask: (owner, summary) => { asks.push(summary); return owner.kind === 'session' ? { approvalId: 'a1', decision: Promise.resolve({ allow: answer, reason: '' }) } : { approvalId: null, decision: Promise.resolve({ allow: false, reason: 'nobody' }) }; },
  });
  const vaultActions = new VaultActions({ config, sessions, log, audit, signIns, files: () => files });
  actions = new BrowserActions({ config, sessions, log, audit, vault: vaultActions });
  steps = new BrowserStepRuns({ config, sessions, actions, profiles });
});
afterEach(async () => { for (const b of sessions.list()) await sessions.close(b.id, 'agent'); answer = true; rules = { allow: [], never: [] }; asks.length = 0; });
afterAll(async () => { await sessions.stopAll(); await site.close(); await databases.close().catch(() => {}); });

const home = (p = '/') => `http://127.0.0.1:${site.port}${p}`;
let n = 0;
const agent = () => ({ kind: 'session' as const, id: `s${++n}` });
const settle = (ms = 600) => new Promise((r) => setTimeout(r, ms));
const pageOf = (b: LiveBrowser) => b.tabs.get(b.active)!.page;
const refOf = (snap: string, role: string, name: string) => new RegExp(`${role} "${name}"[^\\n]*\\[ref=(\\w+)\\]`).exec(snap)?.[1];

describe('agent browser phase 2 on a real browser', () => {
  it('a sealed profile keeps a sign-in across browsers, is held by one browser at a time, and its file never shows the cookie', async () => {
    const p = await profiles.create('p1', 'Shop');
    const first = await sessions.start('p1', agent(), undefined, p.id);
    await expect(sessions.start('p1', agent(), undefined, p.id)).rejects.toMatchObject({ status: 409 });
    await actions.run(first, 'navigate', { url: home('/login') });
    await sessions.close(first.id, 'agent');
    const sealed = fs.readFileSync(path.join(config.browserProfilesDir, `${p.id}.sealed`));
    expect(sealed.includes(Buffer.from(COOKIE))).toBe(false);
    expect((await profiles.list('p1'))[0]).toMatchObject({ inUse: false, authorityDomains: ['127.0.0.1'] });
    const again = await sessions.start('p1', agent(), undefined, p.id);
    expect(again.authority.has('127.0.0.1')).toBe(true);
    await actions.run(again, 'navigate', { url: home('/who') });
    expect((await actions.run(again, 'extract', { what: 'text' })).text).toContain('known');
    expect((await actions.run(again, 'snapshot', {})).text).not.toContain(COOKIE);
    const fresh = await sessions.start('p1', agent());
    await actions.run(fresh, 'navigate', { url: home('/who') });
    expect((await actions.run(fresh, 'extract', { what: 'text' })).text).toContain('stranger');
  });

  it('a saved sign-in is typed only on its exact https origin; the site gets it, the agent, the log, the audit and the frames never do', async () => {
    await signIns.create('p1', { label: 'Bank', origin: 'https://bank.test', username: USER, password: PASS });
    const posted: string[] = [];
    const b = await sessions.start('p1', agent());
    // Answered here instead of the internet: https pages with no certificate to fake.
    await b.context!.route(/^https:\/\/(bank\.test|bank\.test\.evil\.example|login\.bank\.test)\//, async (route) => {
      if (route.request().method() === 'POST') { posted.push(route.request().postData() ?? ''); return route.fulfill({ contentType: 'text/html', body: '<title>welcome</title>welcome' }); }
      return route.fulfill({ contentType: 'text/html', body: LOGIN });
    });
    const frames: { filling: boolean; jpeg: string }[] = [];
    b.watchers.add((e: BrowserStreamEvent) => { if (e.type === 'frame') frames.push({ filling: b.filling, jpeg: e.jpeg }); });
    b.cast = new Screencast(config, b);
    await b.cast.follow();

    for (const url of ['https://bank.test.evil.example/signin', 'https://login.bank.test/signin', home('/signin')]) {
      await actions.run(b, 'navigate', { url });
      await expect(actions.run(b, 'sign-in', { signIn: 'Bank' })).rejects.toMatchObject({ status: 403 });
    }
    expect(asks).toEqual([]);
    expect(posted).toEqual([]);

    await actions.run(b, 'navigate', { url: 'https://bank.test/signin' });
    expect((await actions.run(b, 'sign-in', {})).text).toContain('"Bank"');
    const answerText = (await actions.run(b, 'sign-in', { signIn: 'Bank' })).text;
    await settle();
    expect(asks).toHaveLength(1);
    expect(posted).toHaveLength(1);
    expect(decodeURIComponent(posted[0]!)).toContain(PASS);
    const everything = JSON.stringify([answerText, audits, await log.list(b.id, 0, 500), (await actions.run(b, 'snapshot', {})).text]);
    expect(everything).not.toContain(PASS);
    expect(everything).not.toContain(USER);
    expect(frames.some((f) => f.filling)).toBe(false);
    expect(b.authority.has('bank.test')).toBe(true);
  });

  it('the person says no: the saved sign-in is not typed', async () => {
    answer = false;
    const posted: string[] = [];
    const b = await sessions.start('p1', agent());
    await b.context!.route(/^https:\/\/bank\.test\//, (route) => { if (route.request().method() === 'POST') posted.push('x'); return route.fulfill({ contentType: 'text/html', body: LOGIN }); });
    await actions.run(b, 'navigate', { url: 'https://bank.test/signin' });
    await expect(actions.run(b, 'sign-in', { signIn: 'Bank' })).rejects.toMatchObject({ status: 403 });
    await settle(300);
    expect(posted).toEqual([]);
    expect(await pageOf(b).locator('input[type=password]').inputValue()).toBe('');
  });

  it('a download goes into the file store with a FileRef; one over the limit is refused; nothing is left outside the session folder', async () => {
    const b = await sessions.start('p1', agent());
    await actions.run(b, 'navigate', { url: home('/') });
    const snap = (await actions.run(b, 'snapshot', {})).text;
    const small = await actions.run(b, 'click', { ref: refOf(snap, 'link', 'Small file') });
    await settle(1500);
    const note = `${small.text}\n${(await actions.run(b, 'snapshot', {})).text}`;
    const kept = [...b.files.values()];
    expect(kept).toHaveLength(1);
    expect(note).toContain(kept[0]!.fileId);
    expect(kept[0]).toMatchObject({ name: 'small.txt', size: 19 });
    await actions.run(b, 'click', { ref: refOf(snap, 'link', 'Big file') });
    await settle(1500);
    expect((await actions.run(b, 'snapshot', {})).text).toMatch(/not kept: it is 5000 bytes/);
    expect(b.files.size).toBe(1);
    const downloads = path.join(b.dir, 'downloads');
    expect(fs.existsSync(downloads) ? fs.readdirSync(downloads) : []).toEqual([]);
    await expect(actions.run(b, 'upload', { ref: 'e1', fileId: 'C:/Windows/win.ini' })).rejects.toMatchObject({ status: 422 });
    await expect(actions.run(b, 'upload', { ref: 'e1', fileId: '22222222-2222-4222-8222-222222222222' })).rejects.toMatchObject({ status: 403 });
  });

  it('browser.act: a payment waits for the person; only the one action they allowed, asked the same way, goes on', async () => {
    const req = { projectId: 'p1', runId: 'r1', url: home('/'), extract: 'text' as const, screenshot: false, actions: [{ do: 'type' as const, target: { label: 'Card number' }, text: '4111' }, { do: 'click' as const, target: { role: 'button', name: 'Pay now' } }] };
    site.hits.length = 0;
    const first = await steps.run(req, new AbortController().signal);
    expect(first.needs?.index).toBe(0);
    expect(site.hits.some((h) => h.startsWith('POST /pay'))).toBe(false);
    const stale = await steps.run({ ...req, approved: { index: 0, summary: 'something else' } }, new AbortController().signal);
    expect(stale.needs).toEqual(first.needs);
    // The card was typed with approval; paying is a second approved action, which a step never carries out on the same run.
    await expect(steps.run({ ...req, approved: first.needs! }, new AbortController().signal)).rejects.toThrow(/step of its own/);
    expect(site.hits.some((h) => h.startsWith('POST /pay'))).toBe(false);
    await expect(steps.run({ ...req, actions: [{ do: 'click', target: { role: 'button', name: 'Search' } }] }, new AbortController().signal)).resolves.toMatchObject({ url: expect.stringContaining('/search?q='), content: 'ok' });
    expect(sessions.list()).toEqual([]);
  });

  it('a site the project set to never is refused by the proxy', async () => {
    rules = { allow: [], never: ['localhost'] };
    const b = await sessions.start('p1', agent());
    await actions.run(b, 'navigate', { url: `http://localhost:${site.port}/` }).catch(() => {});
    expect([...b.refused.keys()]).toContain('localhost');
    expect(b.refused.get('localhost')!.why).toMatch(/never opens localhost/);
  });
});
