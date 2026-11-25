import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { Scope } from '../../access/index.ts';

// Which catalogue actions the person opted in to offer to ERZA's MCP tool server; off unless a row says so.
export class ExposureStore {
  private readonly db: () => Promise<Database>;

  constructor(db: () => Promise<Database>) { this.db = db; }

  async isExposed(id: string, scope: Scope): Promise<boolean> {
    return (await (await this.db()).query<{ n: number }>('SELECT 1 AS n FROM action_exposure WHERE action_id = $1 AND scope_kind = $2 AND scope_id = $3', [id, scope.kind, scope.id])).length > 0;
  }

  async expose(id: string, scope: Scope, by: string): Promise<void> {
    await (await this.db()).run('INSERT INTO action_exposure (action_id, scope_kind, scope_id, exposed_by, exposed_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (action_id, scope_kind, scope_id) DO NOTHING', [id, scope.kind, scope.id, by, new Date().toISOString()]);
  }

  async hide(id: string, scope: Scope): Promise<void> {
    await (await this.db()).run('DELETE FROM action_exposure WHERE action_id = $1 AND scope_kind = $2 AND scope_id = $3', [id, scope.kind, scope.id]);
  }

  async list(scope: Scope): Promise<string[]> {
    return (await (await this.db()).query<{ action_id: string }>('SELECT action_id FROM action_exposure WHERE scope_kind = $1 AND scope_id = $2 ORDER BY action_id', [scope.kind, scope.id])).map((r) => r.action_id);
  }
}
