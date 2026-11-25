import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { HttpError } from '../../shared/http.ts';
import { BOARD_MIGRATIONS } from './migrations.ts';

// Opens the structured store, migrates it, then runs the importer once; every store call waits for all three.
export class BoardDb {
  private readonly databases: DatabaseProviders;
  private readonly afterMigrate: (db: Database) => Promise<Map<string, string>>;
  private ready: Promise<Database> | null = null;
  private readonly refused = new Map<string, string>();

  constructor(databases: DatabaseProviders, afterMigrate: (db: Database) => Promise<Map<string, string>> = async () => new Map()) {
    this.databases = databases;
    this.afterMigrate = afterMigrate;
  }

  open(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => {
      await migrate(db, 'board', BOARD_MIGRATIONS);
      for (const [id, reason] of await this.afterMigrate(db)) this.refused.set(id, reason);
      return db;
    });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async isRefused(projectId: string): Promise<boolean> { return (await this.reason(projectId)) !== null; }

  async reason(projectId: string): Promise<string | null> { await this.open(); return this.refused.get(projectId) ?? null; }

  // A project whose import did not verify takes no writes. It waits for the import first, so a write during start-up cannot slip past.
  async guard(projectId: string): Promise<void> {
    const reason = await this.reason(projectId);
    if (reason) throw new HttpError(`${reason} The board is read-only until that is settled.`, 409);
  }
}
