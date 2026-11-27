import { jsonText, type Database } from '../../../shared/infrastructure/database/index.ts';

export type MapItemState = 'new' | 'started' | 'done' | 'failed' | 'cancelled' | 'skipped' | 'blocked';
export interface ItemFacts { cardId?: string; writes?: string[] }
export interface MapItemWrite { input: unknown; state?: MapItemState; child?: string; result?: unknown; error?: string; label?: string | null; facts?: ItemFacts | null }
export interface MapItemRow { idx: number; state: MapItemState; child: string | null; error: string | null; label: string | null; facts: ItemFacts | null; attempts: number }
export const RETRYABLE: readonly MapItemState[] = ['failed', 'blocked', 'cancelled'];
const SETTLED = "('done', 'failed', 'cancelled', 'skipped', 'blocked')";
export interface MapProgress { n: number; settled: number; started: number }

const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const rowsOf = (items: MapItemWrite[]) => items.map((i) => ({ input: i.input ?? null, state: i.state ?? 'new', child: i.child ?? null, result: i.result ?? null, error: i.error ?? null, label: i.label ?? null, facts: i.facts ?? null }));
const INSERT = "INSERT INTO run_map_item (run_id, node_key, idx, input, state, child_run_id, result, error, label, facts) SELECT $1, $2, $4::int + e.ord - 1, e.v->'input', e.v->>'state', e.v->>'child', CASE WHEN e.v->>'state' = 'done' THEN e.v->'result' END, e.v->>'error', e.v->>'label', NULLIF(e.v->'facts', 'null'::jsonb) FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS e(v, ord)";

export class MapItemStore {
  private readonly db: () => Promise<Database>;
  constructor(db: () => Promise<Database>) { this.db = db; }

  async put(runId: string, key: string, items: MapItemWrite[]): Promise<void> {
    await (await this.db()).transaction(async (tx) => {
      await tx.run('DELETE FROM run_map_item WHERE run_id = $1 AND node_key = $2', [runId, key]);
      await tx.run(INSERT, [runId, key, jsonText(rowsOf(items)), 0]);
    });
  }

  // New items after the last; a second append of the same indexes, after a restart, adds nothing.
  async append(runId: string, key: string, from: number, items: MapItemWrite[]): Promise<void> {
    await (await this.db()).run(`${INSERT} ON CONFLICT (run_id, node_key, idx) DO NOTHING`, [runId, key, jsonText(rowsOf(items)), from]);
  }

  // Takes a failed, blocked or cancelled item back to started, with no run yet; refused once the map has closed.
  async claim(runId: string, key: string, idx: number, from: MapItemState): Promise<boolean> {
    return (await (await this.db()).run("UPDATE run_map_item SET state = 'started', child_run_id = NULL, attempts = attempts + 1 WHERE run_id = $1 AND node_key = $2 AND idx = $3 AND state = $4 AND NOT closed", [runId, key, idx, from])).changes === 1;
  }

  // Closes the map only while every item is settled, in one statement, so a claim lands either before it (and the map waits) or after it (and is refused).
  async close(runId: string, key: string, n: number): Promise<boolean> {
    return (await (await this.db()).run(`UPDATE run_map_item SET closed = true WHERE run_id = $1 AND node_key = $2 AND NOT EXISTS (SELECT 1 FROM run_map_item o WHERE o.run_id = $1 AND o.node_key = $2 AND o.state NOT IN ${SETTLED})`, [runId, key])).changes === n;
  }

  // spent: a run was started under this attempt number, so the next retry must not reuse it.
  async unclaim(runId: string, key: string, idx: number, back: MapItemRow, spent = false): Promise<void> {
    await (await this.db()).run(`UPDATE run_map_item SET state = $4, child_run_id = $5, attempts = $6 WHERE run_id = $1 AND node_key = $2 AND idx = $3 AND state = 'started' AND child_run_id IS NULL`, [runId, key, idx, back.state, back.child, back.attempts + (spent ? 1 : 0)]);
  }

  async restarted(runId: string, key: string, idx: number, child: string): Promise<void> {
    await (await this.db()).run("UPDATE run_map_item SET child_run_id = $4, error = NULL, result = NULL WHERE run_id = $1 AND node_key = $2 AND idx = $3 AND state = 'started' AND child_run_id IS NULL", [runId, key, idx, child]);
  }

  async inputs(runId: string, key: string, from: number, count: number): Promise<unknown[]> {
    const rows = await (await this.db()).query<{ input: unknown }>('SELECT input FROM run_map_item WHERE run_id = $1 AND node_key = $2 AND idx >= $3 AND idx < $4 ORDER BY idx', [runId, key, from, from + count]);
    return rows.map((r) => json(r.input));
  }

  async started(runId: string, key: string): Promise<{ idx: number; child: string }[]> {
    const rows = await (await this.db()).query<{ idx: number; child_run_id: string }>("SELECT idx, child_run_id FROM run_map_item WHERE run_id = $1 AND node_key = $2 AND state = 'started' AND child_run_id IS NOT NULL ORDER BY idx", [runId, key]);
    return rows.map((r) => ({ idx: Number(r.idx), child: r.child_run_id }));
  }

  // Retries claimed (started, no run yet) whose run was never recorded, as after a restart.
  async unattached(runId: string, key: string): Promise<{ idx: number; attempts: number; label: string | null; facts: ItemFacts | null }[]> {
    const rows = await (await this.db()).query<{ idx: number; attempts: number; label: string | null; facts: unknown }>("SELECT idx, attempts, label, facts FROM run_map_item WHERE run_id = $1 AND node_key = $2 AND state = 'started' AND child_run_id IS NULL ORDER BY idx", [runId, key]);
    return rows.map((r) => ({ idx: Number(r.idx), attempts: Number(r.attempts), label: r.label, facts: json<ItemFacts | null>(r.facts ?? null) }));
  }

  async markStarted(runId: string, key: string, idx: number, child: string): Promise<void> {
    await (await this.db()).run("UPDATE run_map_item SET state = 'started', child_run_id = $4 WHERE run_id = $1 AND node_key = $2 AND idx = $3 AND state = 'new'", [runId, key, idx, child]);
  }

  async settle(runId: string, key: string, idx: number, end: { result: unknown } | { error: string; cancelled?: boolean; blocked?: boolean }): Promise<void> {
    const ok = 'result' in end;
    await (await this.db()).run('UPDATE run_map_item SET state = $4, result = $5, error = $6 WHERE run_id = $1 AND node_key = $2 AND idx = $3', [runId, key, idx, ok ? 'done' : end.cancelled ? 'cancelled' : end.blocked ? 'blocked' : 'failed', ok ? jsonText(end.result) : null, ok ? null : end.error]);
  }

  // Items not started yet are settled skipped with the reason, so none of them starts.
  async skipRest(runId: string, key: string, reason: string): Promise<number> {
    return (await (await this.db()).run("UPDATE run_map_item SET state = 'skipped', error = $3 WHERE run_id = $1 AND node_key = $2 AND state = 'new'", [runId, key, reason])).changes;
  }

  // The item rows of a map step after an index, for the run's items list.
  async rows(runId: string, key: string, after = -1, limit = 1_000_000): Promise<MapItemRow[]> {
    const rows = await (await this.db()).query<{ idx: number; state: MapItemState; child_run_id: string | null; error: string | null; label: string | null; facts: unknown; attempts: number }>('SELECT idx, state, child_run_id, error, label, facts, attempts FROM run_map_item WHERE run_id = $1 AND node_key = $2 AND idx > $3 ORDER BY idx LIMIT $4', [runId, key, after, limit]);
    return rows.map((r) => ({ idx: Number(r.idx), state: r.state, child: r.child_run_id, error: r.error, label: r.label, facts: json<ItemFacts | null>(r.facts ?? null), attempts: Number(r.attempts ?? 1) }));
  }

  // The key of the last visit of a map step in this run, or null when it never ran.
  async latestKey(runId: string, nodeId: string): Promise<string | null> {
    const prefix = `${runId}:${nodeId}:`;
    const row = (await (await this.db()).query<{ node_key: string }>("SELECT node_key FROM run_map_item WHERE run_id = $1 AND left(node_key, length($2)) = $2 AND substr(node_key, length($2) + 1) ~ '^[0-9]+$' ORDER BY CAST(substr(node_key, length($2) + 1) AS INTEGER) DESC LIMIT 1", [runId, prefix]))[0];
    return row?.node_key ?? null;
  }

  async progress(runId: string, key: string): Promise<MapProgress> {
    const r = (await (await this.db()).query<{ n: number; settled: number; started: number }>(`SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE state IN ${SETTLED}) AS settled, COUNT(*) FILTER (WHERE state = 'started') AS started FROM run_map_item WHERE run_id = $1 AND node_key = $2`, [runId, key]))[0];
    return { n: Number(r?.n ?? 0), settled: Number(r?.settled ?? 0), started: Number(r?.started ?? 0) };
  }

  async collect(runId: string, key: string): Promise<{ results: unknown[]; errors: { index: number; error: string }[] }> {
    const rows = await (await this.db()).query<{ idx: number; state: string; result: unknown; error: string | null }>('SELECT idx, state, result, error FROM run_map_item WHERE run_id = $1 AND node_key = $2 ORDER BY idx', [runId, key]);
    return {
      results: rows.map((r) => (r.state === 'done' ? json(r.result) ?? null : null)),
      errors: rows.filter((r) => r.state === 'failed' || r.state === 'cancelled' || r.state === 'skipped' || r.state === 'blocked').map((r) => ({ index: Number(r.idx), error: r.error ?? '' })),
    };
  }
}
