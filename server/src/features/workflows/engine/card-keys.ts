import type { Database } from '../../../shared/infrastructure/database/index.ts';

// The run and every run above and below it, from its root down.
const UP = 'WITH RECURSIVE up(id, parent) AS (SELECT id, parent_run_id FROM run WHERE id = $1 UNION ALL SELECT r.id, r.parent_run_id FROM run r JOIN up ON r.id = up.parent)';
const TREE = `${UP}, tree(id) AS (SELECT id FROM up WHERE parent IS NULL UNION ALL SELECT r.id FROM run r JOIN tree t ON r.parent_run_id = t.id)`;

export interface KeyHeld { key: string; cardId: string | null }

// One row per key a workflow used in a project; a row outlives its card, so a removed card is never made again.
export class CardKeys {
  private readonly db: () => Promise<Database>;
  constructor(db: () => Promise<Database>) { this.db = db; }

  async held(workflowId: string, projectId: string, keys: string[]): Promise<KeyHeld[]> {
    const rows = await (await this.db()).query<{ key: string; card_id: string | null }>('SELECT key, card_id FROM workflow_card_key WHERE workflow_id = $1 AND project_id = $2 AND key = ANY($3::text[])', [workflowId, projectId, keys]);
    return rows.map((r) => ({ key: r.key, cardId: r.card_id }));
  }

  // Claims the keys not yet used, all or none, unless the run's tree would pass the cap; returns the keys claimed.
  async claim(r: { runId: string; workflowId: string; projectId: string; keys: string[]; perRun: number }): Promise<string[]> {
    return (await this.db()).transaction(async (tx) => {
      const root = (await tx.query<{ id: string }>(`${UP} SELECT id FROM up WHERE parent IS NULL`, [r.runId]))[0];
      if (!root) throw new Error('The run is not known, so no card is made.');
      await tx.query('SELECT id FROM run WHERE id = $1 FOR UPDATE', [root.id]);
      const fresh: string[] = [];
      for (const key of r.keys) {
        const got = await tx.query<{ key: string }>('INSERT INTO workflow_card_key (workflow_id, project_id, key, card_id, run_id, created_at) VALUES ($1, $2, $3, NULL, $4, $5) ON CONFLICT DO NOTHING RETURNING key', [r.workflowId, r.projectId, key, r.runId, new Date().toISOString()]);
        if (got.length) fresh.push(key);
      }
      const made = Number((await tx.query<{ n: number }>(`${TREE} SELECT count(*)::int AS n FROM workflow_card_key WHERE run_id IN (SELECT id FROM tree)`, [r.runId]))[0]?.n ?? 0);
      if (made > r.perRun) throw new Error(`This run and the runs it started may make at most ${r.perRun} cards; making ${fresh.length} more would pass it.`);
      return fresh;
    });
  }

  async settle(workflowId: string, projectId: string, made: { key: string; cardId: string }[]): Promise<void> {
    const db = await this.db();
    for (const m of made) await db.run('UPDATE workflow_card_key SET card_id = $4 WHERE workflow_id = $1 AND project_id = $2 AND key = $3', [workflowId, projectId, m.key, m.cardId]);
  }

  async release(workflowId: string, projectId: string, keys: string[]): Promise<void> {
    await (await this.db()).run('DELETE FROM workflow_card_key WHERE workflow_id = $1 AND project_id = $2 AND key = ANY($3::text[]) AND card_id IS NULL', [workflowId, projectId, keys]);
  }
}
