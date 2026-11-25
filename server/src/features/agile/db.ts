import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { AGILE_MIGRATIONS } from './migrations.ts';

export class AgileDb {
  private readonly databases: DatabaseProviders;
  private ready: Promise<Database> | null = null;
  constructor(databases: DatabaseProviders) { this.databases = databases; }

  open(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'agile', AGILE_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async forget(projectId: string): Promise<void> {
    const db = await this.open();
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM card_estimate WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM agile_iteration WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM agile_ritual_state WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM agile_iteration_report WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM import_preview WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM agile_mapping WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM agile_external WHERE project_id = $1', [projectId]);
    });
  }
}
