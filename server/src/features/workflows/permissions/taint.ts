import type { Database } from '../../../shared/infrastructure/database/index.ts';

export interface TaintStore {
  mark(runId: string, nodeId: string, source: string): Promise<boolean>;
  has(runId: string): Promise<boolean>;
}

// Taint is sticky for a run: the first mark stays, and a later one changes nothing.
export function taintStore(db: () => Promise<Database>): TaintStore {
  return {
    async mark(runId, nodeId, source) {
      const { changes } = await (await db()).run('INSERT INTO run_taint (run_id, node_id, source, at) SELECT $1, $2, $3, $4 WHERE NOT EXISTS (SELECT 1 FROM run_taint WHERE run_id = $1)', [runId, nodeId, source, new Date().toISOString()]);
      return changes > 0;
    },
    async has(runId) {
      return (await (await db()).query('SELECT 1 FROM run_taint WHERE run_id = $1', [runId])).length > 0;
    },
  };
}
