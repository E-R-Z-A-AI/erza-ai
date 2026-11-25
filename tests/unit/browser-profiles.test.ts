import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BrowserProfiles, type StorageState } from '../../server/src/features/browser/profiles.ts';
import { SavedRows } from '../../server/src/features/browser/saved-rows.ts';
import { BrowserSignIns, savedOrigin } from '../../server/src/features/browser/signins.ts';
import { allowedBy, BrowserSites, checkedDomain, neverRefusal } from '../../server/src/features/browser/site-rules.ts';
import { isProtected } from '../../server/src/features/sessions/protected.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { Store } from '../../server/src/shared/store.ts';
import { KeyVault, passphraseRun } from '../../server/src/shared/vault.ts';
import { tempDir } from '../support/fixture.ts';

const data = tempDir('browser-profiles');
const config = loadConfig({ ACC_DATA_DIR: data, ACC_VAULT_PASSPHRASE: 'test-passphrase', ACC_BROWSER_PROFILES_MAX: '2', ACC_BROWSER_PROFILE_MAX_BYTES: '4000', ACC_BROWSER_PROFILE_IDLE_DAYS: '1' });
const store = new Store(data);
const databases = new DatabaseProviders({ dataDir: data, databaseUrl: '', databaseMaxConnections: 2 });
const rows = new SavedRows(databases);
const audits: AuditNote[] = [];
const vault = (file: string) => new KeyVault(config, store, passphraseRun('test-passphrase'), 'linux', file);
const profileVault = vault('browser-profile-keys.json');
let now = new Date('2026-11-25T10:00:00Z');
const profiles = new BrowserProfiles({ config, rows, vault: profileVault, audit: (n) => audits.push(n), now: () => now });
afterAll(async () => { await databases.close().catch(() => {}); });

const COOKIE = 'sess-7f3a9c-very-secret-cookie';
const state = (value = COOKIE): StorageState => ({ cookies: [{ name: 'sid', value, domain: 'bank.example', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], origins: [{ origin: 'https://bank.example', localStorage: [{ name: 'token', value: `ls-${value}` }] }] });
const sealedFile = (id: string) => path.join(config.browserProfilesDir, `${id}.sealed`);

describe('sealed browser profiles', () => {
  it('seals the cookies at rest: the file on disk never holds them in the clear, and opens again to the same state', async () => {
    const p = await profiles.create('p1', 'Bank');
    expect(p).toMatchObject({ name: 'Bank', inUse: false, bytes: 0, authorityDomains: [] });
    const first = await profiles.take(p.id, 'p1', 'b1');
    expect(first.state).toBeNull();
    expect(await profiles.keep(p.id, 'b1', state(), ['bank.example'])).toBe(true);
    profiles.release(p.id, 'b1');
    const disk = fs.readFileSync(sealedFile(p.id));
    expect(disk.includes(Buffer.from(COOKIE))).toBe(false);
    expect(disk.includes(Buffer.from('bank.example'))).toBe(false);
    expect(fs.readFileSync(path.join(data, 'browser-profile-keys.json'), 'utf8')).not.toContain(disk.toString('base64').slice(0, 20));
    const again = await profiles.take(p.id, 'p1', 'b2');
    expect(again.state?.cookies[0]?.value).toBe(COOKIE);
    expect(again.authority).toEqual(['bank.example']);
    profiles.release(p.id, 'b2');
  });

  it('is held by one live browser at a time; only that browser writes it back', async () => {
    const p = (await profiles.list('p1')).find((x) => x.name === 'Bank')!;
    await profiles.take(p.id, 'p1', 'b1');
    await expect(profiles.take(p.id, 'p1', 'b2')).rejects.toMatchObject({ status: 409 });
    expect((await profiles.list('p1'))[0]!.inUse).toBe(true);
    expect(await profiles.keep(p.id, 'b2', state('other'), [])).toBe(false);
    await expect(profiles.remove(p.id, 'p1')).rejects.toMatchObject({ status: 409 });
    profiles.release(p.id, 'b2');
    expect((await profiles.list('p1'))[0]!.inUse).toBe(true);
    profiles.release(p.id, 'b1');
    expect((await profiles.list('p1'))[0]!.inUse).toBe(false);
  });

  it('is never opened from another project, and a too-large state is not saved', async () => {
    const p = (await profiles.list('p1')).find((x) => x.name === 'Bank')!;
    await expect(profiles.take(p.id, 'p2', 'b9')).rejects.toMatchObject({ status: 404 });
    await profiles.take(p.id, 'p1', 'b3');
    expect(await profiles.keep(p.id, 'b3', state('x'.repeat(5000)), [])).toBe(false);
    profiles.release(p.id, 'b3');
    expect(audits.some((a) => a.action === 'browser profile not saved')).toBe(true);
  });

  it('a profile whose seal does not match is refused, not opened half-way', async () => {
    const p = await profiles.create('p1', 'Broken');
    fs.mkdirSync(config.browserProfilesDir, { recursive: true });
    fs.writeFileSync(sealedFile(p.id), Buffer.from('not a sealed profile at all, just bytes'));
    await expect(profiles.take(p.id, 'p1', 'b4')).rejects.toThrow(/cannot be opened/);
    await expect(profiles.take(p.id, 'p1', 'b4')).rejects.toThrow(/cannot be opened/);
    await expect(profiles.create('p1', 'Third')).rejects.toMatchObject({ status: 409 });
    await profiles.remove(p.id, 'p1');
  });

  it('delete wipes the key, the file and the row', async () => {
    const p = (await profiles.list('p1')).find((x) => x.name === 'Bank')!;
    await profiles.remove(p.id, 'p1');
    expect(fs.existsSync(sealedFile(p.id))).toBe(false);
    expect(profileVault.has(`browser-profile:${p.id}`)).toBe(false);
    expect(await profiles.list('p1')).toEqual([]);
  });

  it('a profile nobody used for the idle days is deleted by the sweep', async () => {
    const p = await profiles.create('p1', 'Old');
    now = new Date(now.getTime() + 2 * 86_400_000);
    expect(await profiles.sweep()).toBe(1);
    expect(profileVault.has(`browser-profile:${p.id}`)).toBe(false);
  });

  it('the profiles folder is a protected path, like the live folder', () => {
    expect(config.protectedPaths).toContain(config.browserProfilesDir);
    expect(isProtected(sealedFile('abc'), 'D:/some-project', config.protectedPaths)).toBe(true);
  });
});

describe('saved sign-ins', () => {
  const signIns = new BrowserSignIns({ config, rows, vault: vault('browser-signin-keys.json'), audit: (n) => audits.push(n) });

  it('take exactly one https origin: no http, no path, no user name; a subdomain is another origin', () => {
    expect(savedOrigin('https://Bank.Example/')).toBe('https://bank.example');
    for (const bad of ['http://bank.example', 'https://bank.example/login', 'https://me@bank.example', 'bank.example', 'javascript:alert(1)']) expect(() => savedOrigin(bad), bad).toThrow();
    expect(savedOrigin('https://login.bank.example')).not.toBe(savedOrigin('https://bank.example'));
  });

  it('keeps the user name and password in the vault only: no view, row or audit carries them', async () => {
    const view = await signIns.create('p1', { label: 'Bank', origin: 'https://bank.example', username: 'noor@example.com', password: 'Pw-0f-the-person' });
    expect(JSON.stringify(view)).not.toMatch(/noor@|Pw-0f/);
    expect(JSON.stringify(await signIns.list('p1'))).not.toMatch(/noor@|Pw-0f/);
    expect(JSON.stringify(audits)).not.toMatch(/noor@|Pw-0f/);
    expect(fs.readFileSync(path.join(data, 'browser-signin-keys.json'), 'utf8')).not.toMatch(/noor@|Pw-0f/);
    const row = (await signIns.rows('p1'))[0]!;
    expect(await signIns.secret(row)).toEqual({ username: 'noor@example.com', password: 'Pw-0f-the-person' });
    await signIns.remove(view.id, 'p1');
    expect(await signIns.list('p1')).toEqual([]);
  });
});

describe('site rules', () => {
  const changed: string[] = [];
  const sites = new BrowserSites({ config, rows, audit: (n) => audits.push(n), changed: (p) => changed.push(p) });

  it('take a plain site name, and mark allow as loosening', async () => {
    expect(checkedDomain('Bank.Example')).toBe('bank.example');
    for (const bad of ['https://bank.example', 'bank.example/path', 'localhost', '', 'a b.example']) expect(() => checkedDomain(bad), bad).toThrow();
    expect(await sites.set('p1', 'bank.example', 'allow')).toMatchObject({ domain: 'bank.example', decision: 'allow', risk: 'loosens' });
    await sites.set('p1', 'tracker.example', 'never');
    await expect(sites.set('p1', 'x.example', 'maybe')).rejects.toThrow(/decision/);
    expect(changed).toEqual(['p1', 'p1']);
    const rules = await sites.rules('p1');
    expect(allowedBy(['bank.example', 'www.bank.example', 'other.example'], rules)).toEqual(['bank.example', 'www.bank.example']);
    expect(neverRefusal('cdn.tracker.example', rules)).toMatch(/never opens tracker.example/);
    expect(neverRefusal('nottracker.example', rules)).toBeNull();
    expect(await sites.rules('p2')).toEqual({ allow: [], never: [] });
    await sites.remove('p1', 'bank.example');
    await expect(sites.remove('p1', 'bank.example')).rejects.toMatchObject({ status: 404 });
  });
});
