import { randomUUID } from 'node:crypto';
import type { Database } from '../../../shared/infrastructure/database/index.ts';

export interface Grant { id: string; workflowId: string; toolKey: string; grantedBy: string; grantedAt: string; expiresAt: number }
interface Raw { id: string; workflow_id: string; tool_key: string; granted_by: string; granted_at: string; expires_at: string | number }
const grant = (r: Raw): Grant => ({ id: r.id, workflowId: r.workflow_id, toolKey: r.tool_key, grantedBy: r.granted_by, grantedAt: r.granted_at, expiresAt: Number(r.expires_at) });

// "Approve and remember": one tool of one workflow, whatever its arguments, until it expires. Never exported; the rows are the only copy.
export class GrantStore {
  private readonly db: () => Promise<Database>;

  constructor(db: () => Promise<Database>) { this.db = db; }

  async grant(g: { workflowId: string; toolKey: string; by: string; hours: number; now?: number }): Promise<Grant> {
    const now = g.now ?? Date.now();
    const row = { id: randomUUID(), at: new Date(now).toISOString(), expires: now + g.hours * 3_600_000 };
    const db = await this.db();
    await db.run(
      'INSERT INTO approval_grant (id, workflow_id, tool_key, granted_by, granted_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (workflow_id, tool_key) DO UPDATE SET granted_by = $4, granted_at = $5, expires_at = $6',
      [row.id, g.workflowId, g.toolKey, g.by, row.at, row.expires],
    );
    return (await this.list(g.workflowId, now)).find((x) => x.toolKey === g.toolKey)!;
  }

  async active(workflowId: string, toolKey: string, now = Date.now()): Promise<boolean> {
    const rows = await (await this.db()).query<{ id: string }>('SELECT id FROM approval_grant WHERE workflow_id = $1 AND tool_key = $2 AND expires_at > $3', [workflowId, toolKey, now]);
    return rows.length > 0;
  }

  async list(workflowId: string, now = Date.now()): Promise<Grant[]> {
    const db = await this.db();
    await db.run('DELETE FROM approval_grant WHERE expires_at <= $1', [now]);
    return (await db.query<Raw>('SELECT * FROM approval_grant WHERE workflow_id = $1 ORDER BY granted_at', [workflowId])).map(grant);
  }

  async revoke(workflowId: string, id: string): Promise<boolean> {
    return (await (await this.db()).run('DELETE FROM approval_grant WHERE workflow_id = $1 AND id = $2', [workflowId, id])).changes > 0;
  }
}
