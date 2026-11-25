import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseProviders, DatabaseUnavailableError, openPglite, readRecovery } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { populate } from '../support/populate.ts';
import { launchServer, startServer, type ServerProcess } from '../support/server-process.ts';
import { sleep, until } from '../support/workflow-http.ts';

const running: ServerProcess[] = [];
const start = async (dir: string) => { const s = await startServer(dir); running.push(s); return s; };
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(running.splice(0).map((s) => s.stop())); });

const asides = (dir: string, prefix = 'structured') => fs.readdirSync(dir).filter((n) => n.startsWith(`${prefix}.unreadable-`) || n.startsWith(`${prefix}.sqlite.unreadable-`));
const damage = (dir: string) => fs.writeFileSync(path.join(dir, 'structured', 'global', 'pg_control'), Buffer.alloc(8192, 7));
const providers = (dataDir: string) => new DatabaseProviders({ dataDir, databaseUrl: '', databaseMaxConnections: 2, databaseRetryMs: 20 });

async function brokenFolder(): Promise<string> {
  const dir = tempDir('recovery');
  const first = await start(dir);
  await populate(first);
  await first.stop();
  fs.rmSync(path.join(dir, 'structured.lock'), { force: true });
  damage(dir);
  return dir;
}

describe('a structured database that cannot be opened', () => {
  it('is moved whole to a named folder, a new one starts, the record says so, and the Inbox shows it until dismissed', async () => {
    const dir = await brokenFolder();
    const before = fs.readdirSync(path.join(dir, 'structured')).sort();
    const s = await start(dir);
    expect((await s.api('/api/workflows', { method: 'POST', body: { name: 'After' } })).status).toBe(201);

    const [quarantine] = asides(dir);
    expect(quarantine).toMatch(/^structured\.unreadable-\d{4}-\d\d-\d\dT/);
    expect(fs.readdirSync(path.join(dir, quarantine)).sort()).toEqual(before);
    const [entry] = readRecovery(dir);
    expect(entry).toMatchObject({ subject: 'structured-database', state: 'recovered-empty', kind: 'corrupt', quarantine: path.join(dir, quarantine) });
    expect(s.output().split('\n').filter((l) => l.includes('NEW, EMPTY'))).toHaveLength(1);

    const item = ((await s.api('/api/inbox')).body.items as { id: string; kind: string; title: string; detail: string; dismiss: { path: string; body: unknown } }[]).find((i) => i.id.startsWith('store-recovery:'))!;
    expect(item.kind).toBe('health');
    expect(item.title).toContain('new, empty');
    expect(item.detail).toContain('not the original');
    expect(item.detail).toContain(quarantine);
    expect(item.detail).toContain('stop ERZA');

    let again = s;
    for (let i = 0; i < 2; i++) {
      await again.stop();
      again = await start(dir);
      expect(((await again.api('/api/inbox')).body.items as { id: string }[]).some((x) => x.id === item.id)).toBe(true);
    }
    await again.api(item.dismiss.path, { method: 'POST', body: item.dismiss.body });
    expect(((await again.api('/api/inbox')).body.items as { id: string }[]).some((i) => i.id === item.id)).toBe(false);
    expect(fs.existsSync(path.join(dir, quarantine))).toBe(true);
    expect(readRecovery(dir)).toHaveLength(1);
  }, 180_000);

  it('is quarantined once: restarts of the new database never move it', async () => {
    const dir = await brokenFolder();
    let s = await start(dir);
    await s.api('/api/workflows', { method: 'POST', body: { name: 'Kept' } });
    for (let i = 0; i < 2; i++) {
      await s.stop();
      s = await start(dir);
      expect(((await s.api('/api/workflows')).body.workflows as unknown[]).length).toBe(1);
    }
    expect(asides(dir)).toHaveLength(1);
    expect(readRecovery(dir)).toHaveLength(1);
  }, 180_000);

  it('stays unavailable, with the old files untouched and no new database made over them, when the move fails', async () => {
    const dir = tempDir('recovery-move');
    await (await openPglite(path.join(dir, 'structured'))).close();
    damage(dir);
    const files = fs.readdirSync(path.join(dir, 'structured')).sort();
    const real = fs.renameSync.bind(fs);
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('structured')) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      real(from, to);
    });
    const databases = providers(dir);
    await expect(databases.store('structured')).rejects.toBeInstanceOf(DatabaseUnavailableError);
    await expect(databases.store('structured')).rejects.toBeInstanceOf(DatabaseUnavailableError);
    rename.mockRestore();
    expect(fs.readdirSync(path.join(dir, 'structured')).sort()).toEqual(files);
    expect(asides(dir)).toEqual([]);
    const history = readRecovery(dir);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ state: 'unavailable', quarantine: null });
    expect(history[0].reason).toContain('no new database was made over it');
  }, 60_000);

  it('does not treat a busy database as damaged: it waits once and then fails without moving anything', async () => {
    const dir = tempDir('recovery-busy');
    await (await openPglite(path.join(dir, 'structured'))).close();
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(path.join(dir, 'structured.lock'), String(holder.pid));
      await expect(providers(dir).store('structured')).rejects.toThrow(/open in another ERZA process/);
      expect(asides(dir)).toEqual([]);
      expect(readRecovery(dir)).toEqual([]);
    } finally { holder.kill(); }
  }, 60_000);

  it('finishes a recovery that was stopped between the move and the new database, losing nothing', async () => {
    const dir = await brokenFolder();
    const target = path.join(dir, 'structured.unreadable-2026-01-01T00-00-00.000Z');
    fs.renameSync(path.join(dir, 'structured'), target);
    const moved = fs.readdirSync(target).sort();
    fs.writeFileSync(path.join(dir, 'database-recovery.json'), JSON.stringify({ history: [{ id: 'structured-database:cut', subject: 'structured-database', at: '2026-01-01T00:00:00.000Z', kind: 'corrupt', message: 'cut off', attempts: [], original: path.join(dir, 'structured'), quarantine: target, state: 'quarantining', reason: null }] }));
    const s = await start(dir);
    expect((await s.api('/api/workflows', { method: 'POST', body: { name: 'After' } })).status).toBe(201);
    expect(fs.readdirSync(target).sort()).toEqual(moved);
    expect(asides(dir)).toHaveLength(1);
    expect(readRecovery(dir)[0]).toMatchObject({ id: 'structured-database:cut', state: 'recovered-empty' });
  }, 180_000);

  it('says the old files were moved when the stop came after the new database was made, never "nothing changed"', async () => {
    const dir = await brokenFolder();
    const target = path.join(dir, 'structured.unreadable-2026-01-01T00-00-00.000Z');
    fs.renameSync(path.join(dir, 'structured'), target);
    const made = providers(dir);
    await made.store('structured');
    await made.close();
    fs.writeFileSync(path.join(dir, 'database-recovery.json'), JSON.stringify({ history: [{ id: 'structured-database:late', subject: 'structured-database', at: '2026-01-01T00:00:00.000Z', kind: 'corrupt', message: 'cut off', attempts: [], original: path.join(dir, 'structured'), quarantine: target, state: 'quarantining', reason: null }] }));
    const again = providers(dir);
    await again.store('structured');
    await again.close();
    expect(readRecovery(dir)).toEqual([expect.objectContaining({ id: 'structured-database:late', state: 'recovered-empty', quarantine: target })]);
    expect(fs.existsSync(target)).toBe(true);
  }, 120_000);

  it('drops a recovery stopped before anything moved, and recovers afresh with one notice', async () => {
    const dir = await brokenFolder();
    fs.writeFileSync(path.join(dir, 'database-recovery.json'), JSON.stringify({ history: [{ id: 'structured-database:early', subject: 'structured-database', at: '2026-01-01T00:00:00.000Z', kind: 'corrupt', message: 'cut off', attempts: [], original: path.join(dir, 'structured'), quarantine: path.join(dir, 'structured.unreadable-never'), state: 'quarantining', reason: null }] }));
    const p = providers(dir);
    await p.store('structured');
    await p.close();
    const history = readRecovery(dir);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ state: 'recovered-empty' });
    expect(history[0]!.id).not.toBe('structured-database:early');
    expect(asides(dir)).toHaveLength(1);
  }, 120_000);

  it('is recovered by one process only: a second start on the same folder is refused before it opens the database', async () => {
    const dir = await brokenFolder();
    const first = await launchServer(dir);
    running.push(first);
    await until(async () => fs.existsSync(path.join(dir, '.lock')), 20_000, 'the first start to take the folder');
    const others: ServerProcess[] = [];
    for (let i = 0; i < 4; i++) { others.push(await launchServer(dir)); running.push(others[i]); await sleep(400); }
    for (const other of others) {
      expect(await Promise.race([other.exited, sleep(30_000).then(() => 'still running')])).toBe(1);
      expect(other.output()).toContain('already uses the data folder');
      expect(other.output()).not.toContain('NEW, EMPTY');
    }
    await first.ready();
    await until(async () => readRecovery(dir).length === 1, 30_000, 'the one recovery');
    expect(asides(dir)).toHaveLength(1);
    const late = await launchServer(dir);
    running.push(late);
    expect(await late.exited).toBe(1);
    expect(asides(dir)).toHaveLength(1);
  }, 120_000);
});

describe('restoring the database that was set aside', () => {
  it('brings the original workflows and runs back when the steps in the notice are followed', async () => {
    const dir = tempDir('recovery-restore');
    const first = await start(dir);
    const made = await populate(first);
    await first.stop();
    fs.rmSync(path.join(dir, 'structured.lock'), { force: true });
    const control = path.join(dir, 'structured', 'global', 'pg_control');
    fs.renameSync(control, `${control}.away`);

    const second = await start(dir);
    expect(((await second.api('/api/workflows')).body.workflows as unknown[])).toHaveLength(0);
    const item = ((await second.api('/api/inbox')).body.items as { id: string; detail: string }[]).find((i) => i.id.startsWith('store-recovery:'))!;
    const { quarantine, original } = readRecovery(dir)[0];
    await second.stop();

    // The steps, as the notice words them.
    expect(item.detail).toContain(`stop ERZA, rename ${original} (the new one) to another name, move ${quarantine} to ${original}, then start ERZA`);
    fs.rmSync(path.join(dir, 'structured.lock'), { force: true });
    fs.renameSync(original, `${original}-new-empty`);
    fs.renameSync(quarantine as string, original);
    // The cause was a missing file, which the person puts back.
    fs.renameSync(`${control}.away`, control);

    const third = await start(dir);
    const workflows = (await third.api('/api/workflows')).body.workflows as { id: string; name: string }[];
    expect(workflows.map((w) => w.id)).toEqual([made.workflowId]);
    expect((await third.api(`/api/workflow-runs/${made.runId}`)).body.run.status).toBe('finished');
    expect(asides(dir)).toEqual([]);
  }, 240_000);
});

describe('a session search index that cannot be opened', () => {
  it('is moved with a record and a notice, and rebuilt', async () => {
    const dir = tempDir('recovery-index');
    fs.writeFileSync(path.join(dir, 'session-search.sqlite'), 'not a database');
    const s = await start(dir);
    expect((await s.api('/api/session-search/index')).status).toBe(200);
    const [aside] = asides(dir, 'session-search');
    expect(fs.readFileSync(path.join(dir, aside), 'utf8')).toBe('not a database');
    expect(readRecovery(dir)[0]).toMatchObject({ subject: 'session-search-index', state: 'recovered-empty' });
    expect(((await s.api('/api/inbox')).body.items as { id: string }[]).some((i) => i.id.startsWith('store-recovery:session-search-index'))).toBe(true);
  }, 60_000);
});
