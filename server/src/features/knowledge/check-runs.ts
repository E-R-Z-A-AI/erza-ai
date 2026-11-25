import type { EvalReportRow, EvalRun } from '../../../../contracts/knowledge.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';

// One row per route and source of a run; the summary holds counts and times only, never a question or an answer.
const CHECK_RUN_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-check-run',
    up: `CREATE TABLE check_run (run_id TEXT NOT NULL, at TEXT NOT NULL, actor_id TEXT NOT NULL, scope_id TEXT NOT NULL, route TEXT NOT NULL, source_id TEXT NOT NULL, checks INTEGER NOT NULL, estimate_usd REAL NOT NULL, summary JSONB NOT NULL, PRIMARY KEY (run_id, route, source_id));
CREATE INDEX check_run_scope ON check_run (scope_id, actor_id, at);`,
  },
];

export interface RunScope { actorId: string; scopeId: string }
interface Row { run_id: string; at: string; checks: number; estimate_usd: number; summary: unknown }

const DAY_MS = 86_400_000;

export class CheckRuns {
  private readonly databases: DatabaseProviders;
  private readonly keepDays: number;
  private ready: Promise<Database> | null = null;

  constructor(databases: DatabaseProviders, keepDays: number) { this.databases = databases; this.keepDays = keepDays; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'check-run', CHECK_RUN_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async save(run: EvalRun, who: RunScope, now = Date.now()): Promise<void> {
    const db = await this.db();
    await db.transaction(async (tx) => {
      for (const r of run.report) {
        await tx.run('INSERT INTO check_run (run_id, at, actor_id, scope_id, route, source_id, checks, estimate_usd, summary) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [run.runId, run.at, who.actorId, who.scopeId, r.route, r.sourceId, run.checks, run.estimateUsd, JSON.stringify(r)]);
      }
      await tx.run('DELETE FROM check_run WHERE at < $1', [new Date(now - this.keepDays * DAY_MS).toISOString()]);
    });
  }

  // The newest runs first, each with its rows in route and source order.
  async recent(who: RunScope, limit: number, now = Date.now()): Promise<EvalRun[]> {
    if (!this.databases.exists()) return [];
    const db = await this.db();
    const since = new Date(now - this.keepDays * DAY_MS).toISOString();
    const ids = await db.query<{ run_id: string }>('SELECT run_id, max(at) AS at FROM check_run WHERE scope_id = $1 AND actor_id = $2 AND at >= $3 GROUP BY run_id ORDER BY max(at) DESC LIMIT $4', [who.scopeId, who.actorId, since, limit]);
    if (!ids.length) return [];
    const rows = await db.query<Row>('SELECT run_id, at, checks, estimate_usd, summary FROM check_run WHERE run_id = ANY($1::text[]) ORDER BY at DESC, route, source_id', [ids.map((r) => r.run_id)]);
    const runs = new Map<string, EvalRun>();
    for (const r of rows) {
      const run = runs.get(r.run_id) ?? { runId: r.run_id, at: r.at, checks: r.checks, estimateUsd: Number(r.estimate_usd), report: [] };
      run.report.push((typeof r.summary === 'string' ? JSON.parse(r.summary) : r.summary) as EvalReportRow);
      runs.set(r.run_id, run);
    }
    return [...runs.values()];
  }
}
