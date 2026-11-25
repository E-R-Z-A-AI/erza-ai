import fs from 'node:fs';
import path from 'node:path';
import { pendingRestore, STRUCTURED_DIR } from './embedded-backup.ts';
import { classify, DatabaseUnavailableError, newEntry, quarantineTarget, readRecovery, recordRecovery, settleInterrupted, type RecoveryEntry } from './recovery.ts';
import { openPglite, type EmbeddedDatabase } from './pglite.ts';
import { openPostgres } from './postgres.ts';
import type { Database, StoreKind } from './types.ts';

const looksIntact = (dir: string): boolean => {
  try { return /^\d+\s*$/.test(fs.readFileSync(path.join(dir, 'PG_VERSION'), 'utf8')) && fs.statSync(path.join(dir, 'global', 'pg_control')).size >= 8192; } catch { return false; }
};

export interface DatabaseSettings { dataDir: string; databaseUrl: string; databaseMaxConnections: number; databaseRetryMs?: number }

// Features ask for a store of a kind; the settings say which provider serves it. Opened on first use, once.
export class DatabaseProviders {
  private readonly settings: DatabaseSettings;
  private readonly open = new Map<StoreKind, Promise<Database>>();
  private unavailable: DatabaseUnavailableError | null = null;

  constructor(settings: DatabaseSettings) { this.settings = settings; }

  get embeddedDir(): string { return path.join(this.settings.dataDir, STRUCTURED_DIR); }

  // Whether anything was ever stored: reading defaults must not cost the embedded database's memory and start-up.
  exists(): boolean { return !!this.settings.databaseUrl || this.open.size > 0 || fs.existsSync(this.embeddedDir) || pendingRestore(this.settings.dataDir) !== null; }

  store(kind: StoreKind): Promise<Database> {
    if (this.unavailable) return Promise.reject(this.unavailable);
    let held = this.open.get(kind);
    if (!held) {
      held = this.settings.databaseUrl ? openPostgres(this.settings.databaseUrl, this.settings.databaseMaxConnections) : this.openEmbedded();
      held.catch((e) => { this.open.delete(kind); if (e instanceof DatabaseUnavailableError) this.unavailable = e; });
      this.open.set(kind, held);
    }
    return held;
  }

  // The states: open -> (busy: one more try) -> failed to open -> record "quarantining" -> move the whole folder -> create a new one -> "recovered-empty".
  // A move that fails leaves the old files where they are and the database "unavailable"; a new one is never made over them.
  private async openEmbedded(): Promise<Database> {
    const { dataDir } = this.settings;
    const dir = this.embeddedDir;
    settleInterrupted(dataDir, 'structured-database');
    const restore = pendingRestore(dataDir);
    const holds = !restore && fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
    const attempts: string[] = [];
    let failure: unknown = null;
    if (holds && !looksIntact(dir)) failure = new Error('its control files are missing or damaged');
    else {
      for (let n = 1; n <= 2; n++) {
        try {
          const db = await openPglite(dir, restore?.blob);
          if (restore) fs.rmSync(restore.file, { force: true });
          return db;
        } catch (e) {
          failure = e;
          attempts.push(`open ${n}: ${(e as Error).message}`);
          if (!holds || classify(e) !== 'busy' || n === 2) break;
          await new Promise((r) => setTimeout(r, this.settings.databaseRetryMs ?? 0));
        }
      }
    }
    if (!holds || classify(failure) === 'busy') throw failure;
    return this.recover(failure as Error, attempts);
  }

  private async recover(failure: Error, attempts: string[]): Promise<Database> {
    const { dataDir } = this.settings;
    const dir = this.embeddedDir;
    const target = quarantineTarget(dir);
    const entry = newEntry('structured-database', dir, 'corrupt', failure.message, attempts);
    recordRecovery(dataDir, { ...entry, quarantine: target });
    try { fs.renameSync(dir, target); } catch (e) {
      const reason = `The folder could not be moved (${(e as Error).message}), so nothing was changed and no new database was made over it.`;
      recordRecovery(dataDir, { ...entry, quarantine: null, state: 'unavailable', reason, attempts: [...attempts, `move: ${(e as Error).message}`] });
      console.error(`The structured database could not be opened (${failure.message}). ${reason} Restart ERZA to try again.`);
      throw new DatabaseUnavailableError(reason);
    }
    try {
      const db = await openPglite(dir);
      recordRecovery(dataDir, { ...entry, quarantine: target, state: 'recovered-empty', attempts: [...attempts, 'move: done', 'new database: created'] });
      console.error(`The structured database could not be opened (${failure.message}). It was moved to ${target} and ERZA started a NEW, EMPTY one. To get the old one back: stop ERZA, rename ${dir} (the new one), move ${target} to ${dir}, start ERZA.`);
      return db;
    } catch (e) {
      const reason = `The old database was moved to ${target}, but a new one could not be created (${(e as Error).message}).`;
      recordRecovery(dataDir, { ...entry, quarantine: target, state: 'unavailable', reason, attempts: [...attempts, 'move: done', `new database: ${(e as Error).message}`] });
      console.error(reason);
      throw new DatabaseUnavailableError(reason);
    }
  }

  recovery(): RecoveryEntry[] { return readRecovery(this.settings.dataDir); }

  // null when the embedded database was never opened or created: there is nothing to keep.
  async dump(): Promise<Uint8Array | null> {
    if (this.settings.databaseUrl) return null;
    if (!this.open.has('structured') && !fs.existsSync(this.embeddedDir)) return null;
    const db = await this.store('structured') as EmbeddedDatabase;
    return new Uint8Array(await (await db.dump()).arrayBuffer());
  }

  async close(): Promise<void> {
    const all = [...this.open.values()];
    this.open.clear();
    await Promise.all(all.map(async (p) => { try { await (await p).close(); } catch { /* it never opened */ } }));
  }
}
