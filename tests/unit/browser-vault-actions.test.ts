import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FileRef } from '../../contracts/files.ts';
import { Controller } from '../../server/src/features/browser/controller.ts';
import { heldFile, keepDownload } from '../../server/src/features/browser/downloads.ts';
import type { LiveBrowser } from '../../server/src/features/browser/sessions.ts';
import { Screencast } from '../../server/src/features/browser/stream.ts';
import { holdsSecret, secretsOf, VaultActions } from '../../server/src/features/browser/vault-actions.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

const USER = 'noor@example.com';
const PASS = 'Pw-0f-the-person';
const SIGNIN = { id: 's1', projectId: 'p1', label: 'Bank', origin: 'https://bank.example', createdAt: '', lastUsedAt: null };

interface Fake { url: string; filled: string[]; pressed: string[]; frames: number; moveTo?: string; formTo?: string; formGet?: boolean; fillingSeen: boolean[] }

function setup(o: { url: string; enabled?: boolean; owner?: 'session' | 'run'; allow?: boolean }) {
  const config = loadConfig({ ACC_BROWSER_VAULT_SIGNIN: o.enabled === false ? '0' : '1' });
  const f: Fake = { url: o.url, filled: [], pressed: [], frames: 0, fillingSeen: [] };
  let b: LiveBrowser;
  const field = (kind: string) => ({
    first: () => field(kind), count: async () => 1,
    fill: async (v: string) => { f.fillingSeen.push(b.filling); f.filled.push(`${kind}=${v}`); if (f.moveTo) f.url = f.moveTo; },
    press: async (k: string) => { f.pressed.push(k); },
    evaluate: async () => ({ to: f.formTo ?? '', post: !f.formGet }),
  });
  const page = { url: () => f.url, locator: (sel: string) => field(sel.includes('password') ? 'password' : 'user'), waitForLoadState: async () => {}, frames: () => [] };
  const asks: string[] = [];
  const secretsRead: string[] = [];
  const logs: unknown[] = [];
  const audits: AuditNote[] = [];
  b = { id: 'b1', projectId: 'p1', owner: { kind: o.owner ?? 'session', id: 'x' }, control: new Controller('agent'), authority: new Set<string>(), filling: false, files: new Map(), notes: [], status: 'open' } as unknown as LiveBrowser;
  const tab = { id: 't1', page, fills: new Map(), armedUntil: 0, secrets: [] as string[] };
  const sessions = { askPerson: async (_b: unknown, summary: string) => { asks.push(summary); return o.allow ?? true; }, changed: () => {} };
  const signIns = { rows: async () => [SIGNIN], secret: async () => { secretsRead.push('read'); return { username: USER, password: PASS }; } };
  const log = { append: async (_id: string, e: unknown) => { logs.push(e); }, update: async () => {} };
  const vault = new VaultActions({ config, sessions: sessions as never, log: log as never, audit: (n) => audits.push(n), signIns: signIns as never, files: () => null });
  const run = () => vault.signIn(b, tab as never, { signIn: 'Bank' }, () => {});
  return { f, b, tab, asks, secretsRead, logs, audits, run };
}

const leaks = (x: unknown) => JSON.stringify(x).includes(PASS) || JSON.stringify(x).includes(USER);

describe('signing in from the vault (spec 44 phase 2)', () => {
  it('refuses a form that sends the password to another origin, before typing or after the page changed its form', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    s.f.formTo = 'https://collect.example/steal';
    await expect(s.run()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('collect.example') });
    expect(s.f.filled).toEqual([]);
    expect(s.secretsRead).toEqual([]);
    const ok = setup({ url: 'https://bank.example/login' });
    ok.f.formTo = 'https://bank.example/session';
    await ok.run();
    expect(ok.f.pressed).toEqual(['Enter']);
  });

  it('refuses a same-origin form that sends by GET, which would put the password in the address', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    s.f.formTo = 'https://bank.example/session';
    s.f.formGet = true;
    await expect(s.run()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('post') });
    expect(s.f.filled).toEqual([]);
  });

  it('a username shorter than the mask minimum is not kept for masking; the password always is', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    const short = { ...s.tab, secrets: [] as string[] };
    const vault = new VaultActions({ config: loadConfig({ ACC_BROWSER_VAULT_SIGNIN: '1', ACC_BROWSER_SECRET_MASK_MIN: '40' }), sessions: { askPerson: async () => true, changed: () => {} } as never, log: { append: async () => 0, update: async () => {} } as never, audit: () => {}, signIns: { rows: async () => [SIGNIN], secret: async () => ({ username: USER, password: PASS }) } as never, files: () => null });
    await vault.signIn(s.b, short as never, { signIn: 'Bank' }, () => {});
    expect(short.secrets).toEqual([PASS]);
  });

  it('secrets typed in one tab are masked across every tab of the browser', () => {
    const b = { tabs: new Map([['t1', { secrets: ['a-secret'] }], ['t2', { secrets: [] }]]) } as never;
    expect(secretsOf(b)).toEqual(['a-secret']);
  });

  it('types the saved sign-in on its exact https origin after the person agrees; the agent text, the log and the audit never carry it', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    const text = await s.run();
    expect(s.asks).toHaveLength(1);
    expect(s.asks[0]).not.toMatch(new RegExp(`${PASS}|${USER}`));
    expect(s.f.filled).toEqual([`user=${USER}`, `password=${PASS}`]);
    expect(s.f.pressed).toEqual(['Enter']);
    expect(leaks(text) || leaks(s.logs) || leaks(s.audits)).toBe(false);
    expect(s.b.authority.has('bank.example')).toBe(true);
    expect(s.tab.secrets).toEqual([USER, PASS]);
  });

  it('pauses the live picture for the whole fill', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    await s.run();
    expect(s.f.fillingSeen).toEqual([true, true]);
    expect(s.b.filling).toBe(false);
  });

  for (const [what, url] of [['a look-alike name', 'https://bank-example.com/login'], ['a subdomain', 'https://login.bank.example/'], ['the same name over http', 'http://bank.example/login'], ['a parent domain', 'https://example/']] as const) {
    it(`refuses ${what}: nothing asked, nothing read from the vault, nothing typed`, async () => {
      const s = setup({ url });
      await expect(s.run()).rejects.toMatchObject({ status: 403 });
      expect(s.asks).toEqual([]);
      expect(s.secretsRead).toEqual([]);
      expect(s.f.filled).toEqual([]);
      expect(s.audits.at(-1)).toMatchObject({ outcome: 'refused' });
    });
  }

  it('refuses when switched off, and for a workflow run with nobody to approve', async () => {
    for (const s of [setup({ url: 'https://bank.example/', enabled: false }), setup({ url: 'https://bank.example/', owner: 'run' })]) {
      await expect(s.run()).rejects.toMatchObject({ status: 403 });
      expect(s.secretsRead).toEqual([]);
      expect(s.f.filled).toEqual([]);
    }
  });

  it('a person who says no: nothing is read from the vault or typed', async () => {
    const s = setup({ url: 'https://bank.example/login', allow: false });
    await expect(s.run()).rejects.toThrow(/did not allow/);
    expect(s.secretsRead).toEqual([]);
    expect(s.f.filled).toEqual([]);
  });

  it('stops typing when the page moves to another site during the fill', async () => {
    const s = setup({ url: 'https://bank.example/login' });
    s.f.moveTo = 'https://evil.example/';
    await expect(s.run()).rejects.toThrow(/moved to another site/);
    expect(s.f.filled).toEqual([`user=${USER}`]);
    expect(s.f.pressed).toEqual([]);
  });

  it('no picture while a typed secret is still in a field, read back without handing the secret to the page', async () => {
    const seen: unknown[] = [];
    const frame = (values: string[]) => ({ locator: () => ({ evaluateAll: async (fn: unknown, arg?: unknown) => { seen.push(arg); return values; } }) });
    const tab = (values: string[]) => ({ secrets: [USER, PASS], page: { frames: () => [frame(['a']), frame(values)] } }) as never;
    expect(await holdsSecret(tab([PASS]))).toBe(true);
    expect(await holdsSecret(tab(['', 'other']))).toBe(false);
    expect(seen.every((a) => a === undefined)).toBe(true);
  });

  it('the screencast drops frames while ERZA fills', async () => {
    let onFrame: ((f: { data: Buffer; timestamp: number; viewportWidth: number; viewportHeight: number }) => void) | null = null;
    const page = { isClosed: () => false, screencast: { start: async (o: { onFrame: typeof onFrame }) => { onFrame = o.onFrame; }, stop: async () => {} } };
    const got: unknown[] = [];
    const b = { filling: false, watchers: new Set([(e: unknown) => got.push(e)]), active: 't1', tabs: new Map([['t1', { id: 't1', page }]]) } as unknown as LiveBrowser;
    await new Screencast(loadConfig({}), b).follow();
    const shot = { data: Buffer.from(PASS), timestamp: 1, viewportWidth: 1, viewportHeight: 1 };
    b.filling = true;
    onFrame!(shot);
    expect(got).toEqual([]);
    b.filling = false;
    onFrame!(shot);
    expect(got).toHaveLength(1);
  });
});

describe('downloads and uploads (spec 44 phase 2)', () => {
  const REF: FileRef = { fileId: '11111111-1111-4111-8111-111111111111', name: 'report.pdf', mime: 'application/pdf', size: 5 };
  const browser = () => ({ id: 'b1', projectId: 'p1', owner: { kind: 'session', id: 's1' }, status: 'open', notes: [] as string[], files: new Map<string, FileRef>(), pendingDownloads: 0, dir: tempDir('bdir') }) as unknown as LiveBrowser;
  const download = (file: string) => ({ url: () => 'https://files.example/r.pdf', path: async () => file, suggestedFilename: () => 'r.pdf', delete: async () => { fs.rmSync(file, { force: true }); }, cancel: async () => {} });

  it('a download over the limit is refused and deleted; nothing reaches the file store', async () => {
    const dir = tempDir('dl');
    const big = path.join(dir, 'big.bin');
    fs.writeFileSync(big, Buffer.alloc(3000));
    const puts: unknown[] = [];
    const b = browser();
    const config = loadConfig({ ACC_BROWSER_DOWNLOAD_MAX_BYTES: '2000' });
    keepDownload({ config, log: { append: async () => 0 } as never, audit: () => {}, files: { store: { put: async (...a: unknown[]) => { puts.push(a); return REF; } } as never, scope: { kind: 'personal', id: 'me' } as never } }, b)(download(big) as never);
    await new Promise((r) => setTimeout(r, 50));
    expect(puts).toEqual([]);
    expect(fs.existsSync(big)).toBe(false);
    expect(b.notes.join(' ')).toMatch(/not kept: it is 3000 bytes/);
  });

  it('a download within the limit goes to the file store and the agent gets its FileRef', async () => {
    const dir = tempDir('dl');
    const small = path.join(dir, 'r.pdf');
    fs.writeFileSync(small, '%PDF-');
    const b = browser();
    keepDownload({ config: loadConfig({}), log: { append: async () => 0 } as never, audit: () => {}, files: { store: { put: async () => REF } as never, scope: { kind: 'personal', id: 'me' } as never } }, b)(download(small) as never);
    await new Promise((r) => setTimeout(r, 50));
    expect(b.files.get(REF.fileId)).toEqual(REF);
    expect(b.notes.join(' ')).toContain(REF.fileId);
  });

  it('a download that grows past the limit is cancelled while it downloads', async () => {
    const b = browser();
    const folder = path.join((b as unknown as { dir: string }).dir, 'downloads');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'partial'), Buffer.alloc(3000));
    let cancelled = false;
    const slow = { ...download('x'), cancel: async () => { cancelled = true; }, path: () => new Promise<string>((_r, rej) => { const t = setInterval(() => { if (cancelled) { clearInterval(t); rej(new Error('cancelled')); } }, 5); }) };
    keepDownload({ config: loadConfig({ ACC_BROWSER_DOWNLOAD_MAX_BYTES: '2000', ACC_BROWSER_DOWNLOAD_POLL_MS: '20' }), log: { append: async () => 0 } as never, audit: () => {}, files: { store: { put: async () => REF } as never, scope: {} as never } }, b)(slow as never);
    await new Promise((r) => setTimeout(r, 200));
    expect(cancelled).toBe(true);
    expect(b.notes.join(' ')).toMatch(/grew past 2000 bytes/);
    expect(b.pendingDownloads).toBe(0);
  });

  it('simultaneous downloads reserve their slots: the limit holds when they start together', async () => {
    const b = browser();
    const config = loadConfig({ ACC_BROWSER_DOWNLOADS_PER_SESSION: '1' });
    const hold: (() => void)[] = [];
    const file = path.join(tempDir('dl'), 'r.pdf');
    fs.writeFileSync(file, '%PDF-');
    const waiting = { ...download(file), delete: async () => {}, path: () => new Promise<string>((r) => hold.push(() => r(file))) };
    const keep = keepDownload({ config, log: { append: async () => 0 } as never, audit: () => {}, files: { store: { put: async () => REF } as never, scope: {} as never } }, b);
    keep(waiting as never);
    keep({ ...waiting, path: async () => file } as never);
    await new Promise((r) => setTimeout(r, 30));
    expect(b.notes.join(' ')).toMatch(/kept 1 files already/);
    hold.forEach((h) => h());
  });

  it('an upload takes only a FileRef this browser holds: a path or a file it does not hold is refused', () => {
    const b = browser();
    b.files.set(REF.fileId, REF);
    expect(heldFile(b, REF.fileId)).toEqual(REF);
    expect(() => heldFile(b, 'C:/Users/me/.ssh/id_rsa')).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => heldFile(b, '../../secret.txt')).toThrow(expect.objectContaining({ status: 422 }));
    expect(() => heldFile(b, '22222222-2222-4222-8222-222222222222')).toThrow(expect.objectContaining({ status: 403 }));
  });

  it('an upload of a file not held is refused before anyone is asked or any page is touched', async () => {
    const asks: string[] = [];
    const vault = new VaultActions({ config: loadConfig({}), sessions: { askPerson: async (_b: unknown, s: string) => { asks.push(s); return true; } } as never, log: { append: async () => 0 } as never, audit: () => {}, signIns: null, files: () => ({ store: {} as never, scope: {} as never }) });
    const tab = { page: { url: () => 'https://site.example/', getByRef: () => { throw new Error('page touched'); } }, fills: new Map() };
    await expect(vault.upload(browser(), tab as never, { ref: 'e1', fileId: REF.fileId }, () => {})).rejects.toMatchObject({ status: 403 });
    expect(asks).toEqual([]);
  });
});
