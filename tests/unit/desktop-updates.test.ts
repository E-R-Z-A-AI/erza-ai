import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyUpdate, type ApplySteps } from '../../desktop/updates/apply.ts';
import { compareVersions, entryAddress, feedFolder, installerAddress, parseEntry } from '../../desktop/updates/feed.ts';
import { download, readText } from '../../desktop/updates/fetch.ts';
import type { ApplyPlan } from '../../desktop/updates/plan.ts';
import { publisherProblem, signatureKind, type Signature } from '../../desktop/updates/signature.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { timeoutMs: 5_000, redirects: 2, userAgent: 'ERZA/1.0.0 (win32; x64; stable)' };
const sha512 = (b: Buffer) => createHash('sha512').update(b).digest('base64');

describe('the update feed', () => {
  it('orders versions, a pre-release before its release', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0-beta.1')).toBe(1);
    expect(compareVersions('2.0.0-beta.2', '2.0.0-beta.1')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  it('accepts only an entry with a version, a plain file name, a SHA-512 and a size', () => {
    const good = { version: '1.1.0', file: 'ERZA-Setup-1.1.0.exe', sha512: sha512(Buffer.from('x')), size: 1, releaseDate: '2026-11-23' };
    expect(parseEntry(good)).toEqual(good);
    for (const bad of [{ ...good, version: 'latest' }, { ...good, file: '../evil.exe' }, { ...good, file: 'https://elsewhere/x.exe' }, { ...good, sha512: 'abc' }, { ...good, size: 0 }, null]) {
      expect(() => parseEntry(bad)).toThrow();
    }
  });

  it('reads a feed only over https or from a folder on this computer, and keeps the installer beside its entry', () => {
    expect(() => feedFolder('http://updates.example/erza')).toThrow(/https/);
    expect(() => feedFolder('ftp://updates.example/erza')).toThrow(/https/);
    expect(() => feedFolder('https://user:pw@updates.example/erza')).toThrow(/password/);
    const folder = feedFolder('https://updates.example/erza');
    expect(entryAddress(folder, 'beta').href).toBe('https://updates.example/erza/beta.json');
    expect(installerAddress(folder, parseEntry({ version: '1.1.0', file: 'ERZA-Setup-1.1.0.exe', sha512: sha512(Buffer.from('x')), size: 1 })).href).toBe('https://updates.example/erza/ERZA-Setup-1.1.0.exe');
    expect(feedFolder(pathToFileURL(tempDir('feed')).href).protocol).toBe('file:');
  });
});

describe('the update download', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps an installer whose size and SHA-512 match the feed', async () => {
    const dir = tempDir('dl');
    const bytes = Buffer.from('a signed installer');
    fs.writeFileSync(path.join(dir, 'in.exe'), bytes);
    const target = path.join(dir, 'out', 'ERZA-Setup.exe');
    fs.mkdirSync(path.dirname(target));
    await download(pathToFileURL(path.join(dir, 'in.exe')), target, { sha512: sha512(bytes), size: bytes.length }, limits);
    expect(fs.readFileSync(target)).toEqual(bytes);
  });

  it('refuses a tampered installer and leaves nothing behind', async () => {
    const dir = tempDir('dl-bad');
    fs.writeFileSync(path.join(dir, 'in.exe'), 'tampered bytes!!!!');
    const target = path.join(dir, 'ERZA-Setup.exe');
    await expect(download(pathToFileURL(path.join(dir, 'in.exe')), target, { sha512: sha512(Buffer.from('the real installer')), size: 18 }, limits)).rejects.toThrow(/SHA-512/);
    expect(fs.readdirSync(dir)).toEqual(['in.exe']);
    await expect(download(pathToFileURL(path.join(dir, 'in.exe')), target, { sha512: sha512(Buffer.from('x')), size: 3 }, limits)).rejects.toThrow(/larger/);
    expect(fs.readdirSync(dir)).toEqual(['in.exe']);
  });

  it('never fetches over http, also when an https address redirects there', async () => {
    const fetches: string[] = [];
    vi.stubGlobal('fetch', async (url: URL) => { fetches.push(url.href); return new Response(null, { status: 302, headers: { location: 'http://downgrade.example/ERZA-Setup.exe' } }); });
    await expect(readText(new URL('https://updates.example/stable.json'), limits, 1_000)).rejects.toThrow(/only over https/);
    await expect(readText(new URL('http://updates.example/stable.json'), limits, 1_000)).rejects.toThrow(/only over https/);
    expect(fetches).toEqual(['https://updates.example/stable.json']);
  });

  it('stops after the redirects it allows', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 302, headers: { location: 'https://updates.example/again' } }));
    await expect(readText(new URL('https://updates.example/stable.json'), limits, 1_000)).rejects.toThrow(/More than 2 redirects/);
  });
});

describe('the publisher check', () => {
  const trusted = (subject = 'CN=ERZA'): Signature => ({ status: 'Valid', thumbprint: subject === 'CN=ERZA' ? 'AA' : 'BB', subject, issuer: 'CN=Some CA' });
  const test = (thumbprint = 'T1'): Signature => ({ status: 'UnknownError', thumbprint, subject: 'CN=ERZA Test', issuer: 'CN=ERZA Test' });
  const unsigned: Signature = { status: 'NotSigned', thumbprint: null, subject: null, issuer: null };

  it('an unsigned build never updates itself', () => {
    expect(signatureKind(unsigned)).toBe('none');
    expect(publisherProblem(unsigned, trusted())).toMatch(/not signed/);
    expect(publisherProblem(null, trusted())).toMatch(/not signed/);
  });

  it('a trusted build takes only a valid installer from the same publisher', () => {
    expect(publisherProblem(trusted(), { ...trusted(), thumbprint: 'renewed' })).toBeNull();
    expect(publisherProblem(trusted(), trusted('CN=Someone Else'))).toMatch(/Someone Else/);
    expect(publisherProblem(trusted(), { ...trusted(), status: 'HashMismatch' })).toMatch(/not valid/);
    expect(publisherProblem(trusted(), unsigned)).toMatch(/not signed/);
    expect(publisherProblem(trusted(), test())).toMatch(/not valid/);
  });

  it('a test build takes only its own test certificate, intact', () => {
    expect(signatureKind(test())).toBe('test');
    expect(publisherProblem(test(), test())).toBeNull();
    expect(publisherProblem(test(), test('T2'))).toMatch(/test certificate/);
    expect(publisherProblem(test(), { ...test(), status: 'HashMismatch' })).toMatch(/broken/);
    // A CA-issued certificate that Windows no longer trusts (revoked, expired) is not treated as a test certificate.
    expect(publisherProblem({ ...trusted(), status: 'UnknownError' }, trusted())).toMatch(/not valid/);
  });
});

describe('applying an update', () => {
  function world(over: Partial<ApplySteps> = {}) {
    const root = tempDir('apply');
    const appDir = path.join(root, 'ERZA');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(appDir);
    fs.writeFileSync(path.join(appDir, 'ERZA.exe'), 'old');
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(dataDir, 'data-version.json'), JSON.stringify({ format: 1 }));
    fs.writeFileSync(path.join(dataDir, 'projects.json'), 'before');
    const backup = path.join(root, 'backups', 'erza-backup-1');
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, 'data-version.json'), JSON.stringify({ format: 1 }));
    fs.writeFileSync(path.join(backup, 'projects.json'), 'before');
    fs.writeFileSync(path.join(backup, 'manifest.json'), JSON.stringify({ kind: 'erza-backup', version: 1, createdAt: '', source: dataDir, dataFormat: 1, full: false, files: 2, bytes: 1, left: [] }));
    const installer = path.join(root, 'ERZA-Setup-2.0.0.exe');
    fs.writeFileSync(installer, 'setup');
    const plan: ApplyPlan = { waitPid: 1, installer, version: '2.0.0', appDir, exe: 'ERZA.exe', dataDir, backupDir: path.join(root, 'backups'), backup, envFile: path.join(dataDir, '.env'), port: 4517, log: path.join(dataDir, 'update.log'), installTimeoutMs: 1_000, checkTimeoutMs: 1_000, startTimeoutMs: 200, pollMs: 5 };
    const events: string[] = [];
    const steps: ApplySteps = {
      alive: () => false, portFree: async () => true, say: () => {}, record: (o) => { events.push(`record ${o.ok}`); },
      install: async () => { fs.mkdirSync(appDir, { recursive: true }); fs.writeFileSync(path.join(appDir, 'ERZA.exe'), 'new'); events.push('install'); return null; },
      check: async () => { events.push('check'); return null; },
      launch: (exe) => { events.push(`launch ${fs.readFileSync(exe, 'utf8')}`); return 42; },
      answers: async () => true,
      kill: (pid) => { events.push(`kill ${pid}`); },
      ...over,
    };
    return { plan, steps, events, appDir, dataDir, installer };
  }

  it('installs, checks and starts the new version, then drops the old folder and the installer', async () => {
    const w = world();
    const r = await applyUpdate(w.plan, w.steps);
    expect(r.outcome).toMatchObject({ ok: true, kind: 'update' });
    expect(r.start).toBeNull();
    expect(w.events).toEqual(['install', 'check', 'record true', 'launch new']);
    expect(fs.existsSync(`${w.appDir}.previous`)).toBe(false);
    expect(fs.existsSync(w.installer)).toBe(false);
  });

  it('puts the old version back when the new one fails its start check, and leaves the data alone', async () => {
    const w = world({ check: async () => 'ERZA 2.0.0 failed its start check (exit 1).' });
    const r = await applyUpdate(w.plan, w.steps);
    expect(r.outcome.ok).toBe(false);
    expect(r.outcome.detail).toMatch(/start check.*put back\.$/);
    expect(r.start).toBe(path.join(w.appDir, 'ERZA.exe'));
    expect(fs.readFileSync(path.join(w.appDir, 'ERZA.exe'), 'utf8')).toBe('old');
    expect(fs.existsSync(`${w.appDir}.previous`)).toBe(false);
  });

  it('when the new version starts, stamps newer data and never answers, it is stopped and the data backed up before comes back', async () => {
    const w = world({
      answers: async () => { fs.writeFileSync(path.join(w.dataDir, 'data-version.json'), JSON.stringify({ format: 2 })); fs.writeFileSync(path.join(w.dataDir, 'projects.json'), 'migrated'); return false; },
    });
    const r = await applyUpdate(w.plan, w.steps);
    expect(r.outcome.detail).toMatch(/did not answer.*with the data backed up before the update/);
    expect(w.events).toContain('kill 42');
    expect(fs.readFileSync(path.join(w.appDir, 'ERZA.exe'), 'utf8')).toBe('old');
    expect(fs.readFileSync(path.join(w.dataDir, 'projects.json'), 'utf8')).toBe('before');
  });

  it('installs nothing while the old app still runs', async () => {
    const w = world({ alive: () => true });
    const r = await applyUpdate(w.plan, w.steps);
    expect(r.outcome.detail).toMatch(/did not close/);
    expect(w.events).toEqual([]);
    expect(fs.readFileSync(path.join(w.appDir, 'ERZA.exe'), 'utf8')).toBe('old');
  });
});
