import { randomUUID } from 'node:crypto';
import { HttpError } from '../../../shared/http.ts';
import { cleanText, jsonText, migrate, retryOnUniqueViolation, type Database, type DatabaseProviders } from '../../../shared/infrastructure/database/index.ts';
import type { Scope } from '../../access/index.ts';
import type { AppEvent } from '../../events/index.ts';
import { MapItemStore } from './map-store.ts';
import { RUN_MIGRATIONS } from './migrations.ts';
import { TERMINAL, type EngineEvent, type EngineEventBody, type Interrupt, type InterruptDecision, type RunItemFacts, type RunOptions, type RunStatus, type RuntimeStepHandle } from './port.ts';

const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const handleFacts = (h: RuntimeStepHandle | null) => ({ sessionId: h?.sessionId ?? null, ...(h?.personaId ? { personaId: h.personaId } : {}), ...(h?.received ? { received: h.received } : {}), ...(h?.resumed !== undefined ? { resumed: h.resumed } : {}) });
const dump = jsonText;
const ENDED = TERMINAL.map((s) => `'${s}'`).join(', ');
// awaits_run of a wait on the children a step started rather than on one run.
const CHILDREN = 'children';
export const UNKNOWN_SPEND = 'The process stopped during this call';
const MONTH_START = /^\d{4}-\d{2}-01T00:00:00\.000Z$/;

export interface RunRow {
  id: string; workflowId: string; versionId: string; adapter: string; scope: Scope; runAs: string; projectId: string | null;
  status: RunStatus; input: unknown; vars: unknown; output: unknown; failure: string | null; lastSeq: number; startedAt: string; finishedAt: string | null; parentRunId: string | null;
  // A row written before triggers were recorded reads as 'unknown', never as a person's manual start.
  triggerKind: string;
  attended: boolean;
  item: RunItemFacts | null;
}
// costUsd covers the run and every run under it; unpricedSessions are their steps whose cost only the session holds.
export interface RunSummaryRow { id: string; status: RunStatus; startedAt: string; finishedAt: string | null; versionId: string; triggerKind: string; parentRunId: string | null; costUsd: number | null; unpricedSessions: string[]; failure: string | null }
export interface StepWrite { visit: number; attempt: number; nodeId: string; state: 'running' | 'done' | 'failed' | 'waiting'; input?: unknown; output?: unknown; handle?: RuntimeStepHandle; costUsd?: number | null; tokens?: { inputTokens: number; outputTokens: number }; ms?: number | null; error?: string | null }
export interface StepRow { visit: number; attempt: number; nodeId: string; state: string; costUsd: number | null; ms: number | null; error: string | null; capUsd?: number | null }
export interface ReservedRun { id: string; projectId: string | null; trigger: string | null; status: RunStatus; failure: string | null; startedAt: string; finishedAt: string | null; spentUsd: number; priced: boolean }
export type InterruptState = 'open' | 'answering' | 'answered' | 'expired' | 'delivery-failed';
export interface InterruptRow { id: string; runId: string; nodeId: string; state: InterruptState; interrupt: Interrupt; decision: InterruptDecision | null; dueAt: number | null; createdAt: string }
export interface Commit {
  vars?: unknown;
  status?: RunStatus;
  steps?: StepWrite[];
  interrupts?: { id: string; nodeId: string; interrupt: Interrupt; dueAt: number | null }[];
  events?: EngineEventBody[];
  finish?: { status: 'finished' | 'failed' | 'cancelled'; output?: unknown; failure?: string };
  // System waits that ended with this move, closed in the same transaction as the variables that moved past them.
  closeWaits?: string[];
}

interface RawRun { id: string; workflow_id: string; version_id: string; adapter: string; scope_kind: Scope['kind']; scope_id: string; run_as: string; project_id: string | null; state: RunStatus; input: unknown; vars: unknown; output: unknown; failure: string | null; last_seq: number; started_at: string; finished_at: string | null; parent_run_id: string | null; trigger_ref?: unknown; attended?: boolean | null; item?: unknown }
const runRow = (r: RawRun): RunRow => ({ id: r.id, workflowId: r.workflow_id, versionId: r.version_id, adapter: r.adapter, scope: { kind: r.scope_kind, id: r.scope_id }, runAs: r.run_as, projectId: r.project_id, status: r.state, input: json(r.input), vars: json(r.vars), output: json(r.output), failure: r.failure, lastSeq: Number(r.last_seq), startedAt: r.started_at, finishedAt: r.finished_at, parentRunId: r.parent_run_id ?? null, triggerKind: json<{ kind?: string } | null>(r.trigger_ref ?? null)?.kind ?? 'unknown', attended: r.attended === true, item: json<RunItemFacts | null>(r.item ?? null) });
interface RawInterrupt { id: string; run_id: string; node_id: string; state: InterruptState; interrupt: unknown; decision: unknown; due_at: string | number | null; created_at: string }
const interruptRow = (r: RawInterrupt): InterruptRow => ({ id: r.id, runId: r.run_id, nodeId: r.node_id, state: r.state, interrupt: json(r.interrupt), decision: json(r.decision), dueAt: r.due_at === null ? null : Number(r.due_at), createdAt: r.created_at });

function terminalEvent(f: NonNullable<Commit['finish']>): EngineEventBody {
  if (f.status === 'finished') return { kind: 'run-finished', output: f.output ?? null };
  if (f.status === 'cancelled') return { kind: 'run-cancelled', reason: f.failure ?? 'Cancelled.' };
  return { kind: 'run-failed', reason: f.failure ?? 'Failed.' };
}

// The rows ERZA owns for every adapter: runs, steps, events, interrupts. A claim or a lease is a conditional UPDATE, never an in-process lock.
// The sum of a run's steps, null while one of them is unpriced or still under way: its reserve then stands in.
const PRICED_SUM = `(SELECT CASE WHEN EXISTS (SELECT 1 FROM run_step u WHERE u.run_id = r.id AND u.cost_usd IS NULL AND u.state IN ('running', 'done', 'waiting')) THEN NULL ELSE SUM(s.cost_usd) END FROM run_step s WHERE s.run_id = r.id)`;

export class RunStore {
  private readonly databases: DatabaseProviders;
  private readonly notify: (event: AppEvent) => void;
  private ready: Promise<Database> | null = null;

  readonly maps = new MapItemStore(() => this.db());
  private readonly stateMaxBytes: number;

  readonly removed: (runIds: string[]) => void;

  constructor(deps: { databases: DatabaseProviders; notify?: (event: AppEvent) => void; stateMaxBytes?: number; removed?: (runIds: string[]) => void }) { this.databases = deps.databases; this.notify = deps.notify ?? (() => {}); this.stateMaxBytes = deps.stateMaxBytes ?? Infinity; this.removed = deps.removed ?? (() => {}); }

  database(): Promise<Database> { return this.db(); }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'workflow-runs', RUN_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  // The reserve is part of the insert, so a crash cannot leave a run that spends without being counted.
  async create(input: { workflowId: string; versionId: string; adapter: string; input: unknown; opts: RunOptions }): Promise<{ id: string; created: boolean }> {
    const db = await this.db();
    const { opts } = input;
    return retryOnUniqueViolation(async () => {
      if (opts.idempotencyKey) {
        const held = (await db.query<{ id: string }>('SELECT id FROM run WHERE scope_kind = $1 AND scope_id = $2 AND idempotency_key = $3', [opts.scope.kind, opts.scope.id, opts.idempotencyKey]))[0];
        if (held) return { id: held.id, created: false };
      }
      const id = randomUUID();
      await db.run(
        'INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, project_id, trigger_ref, state, input, vars, idempotency_key, started_at, reserve_usd, parent_run_id, parent_node_id, schedule_root_at, attended, item, single_key) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, CASE WHEN $18::boolean THEN $14::text ELSE (SELECT p.schedule_root_at FROM run p WHERE p.id = $16::text) END, $19, $20, $21)',
        [id, input.workflowId, input.versionId, input.adapter, opts.scope.kind, opts.scope.id, opts.runAs, opts.projectId ?? null, dump(opts.trigger), 'pending', dump(input.input), opts.stopAfter ? dump({ stopAfter: opts.stopAfter }) : '{}', opts.idempotencyKey ?? null, new Date().toISOString(), opts.reserveUsd ?? null, opts.parentRunId ?? null, opts.parentNodeId ?? null, opts.trigger?.kind === 'schedule', opts.attended === true, opts.item ? dump(opts.item) : null, opts.singleKey ?? null],
      );
      return { id, created: true };
    });
  }

  async heldByKey(scope: Scope, key: string): Promise<string | null> {
    const row = (await (await this.db()).query<{ id: string }>('SELECT id FROM run WHERE scope_kind = $1 AND scope_id = $2 AND idempotency_key = $3', [scope.kind, scope.id, key]))[0];
    return row?.id ?? null;
  }

  async get(id: string): Promise<RunRow | null> {
    if (!this.databases.exists()) return null;
    const row = (await (await this.db()).query<RawRun>('SELECT * FROM run WHERE id = $1', [id]))[0];
    return row ? runRow(row) : null;
  }

  // A run of another scope is reported as not found, so its existence is not revealed.
  async inScope(id: string, scope: Scope): Promise<RunRow> {
    const row = await this.get(id);
    if (!row || row.scope.kind !== scope.kind || row.scope.id !== scope.id) throw new HttpError('No such run.', 404);
    return row;
  }

  async list(scope: Scope, limit: number): Promise<RunRow[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<RawRun>('SELECT * FROM run WHERE scope_kind = $1 AND scope_id = $2 ORDER BY started_at DESC LIMIT $3', [scope.kind, scope.id, limit])).map(runRow);
  }

  // Newest first; the cursor is the last row of the page before, so rows added meanwhile never shift a page.
  async listOf(workflowId: string, scope: Scope, limit: number, after: { startedAt: string; id: string } | null): Promise<{ rows: RunSummaryRow[]; more: boolean }> {
    if (!this.databases.exists()) return { rows: [], more: false };
    const params: unknown[] = [workflowId, scope.kind, scope.id, limit + 1];
    const page = after ? 'AND (r.started_at, r.id) < ($5, $6)' : '';
    if (after) params.push(after.startedAt, after.id);
    const raw = await (await this.db()).query<{ id: string; state: RunStatus; started_at: string; finished_at: string | null; version_id: string; trigger_ref: unknown; parent_run_id: string | null; failure: string | null; cost: number | null; unpriced: unknown }>(
      `SELECT r.id, r.state, r.started_at, r.finished_at, r.version_id, r.trigger_ref, r.parent_run_id, r.failure, t.cost, t.unpriced FROM run r
       LEFT JOIN LATERAL (WITH RECURSIVE tree(id) AS (SELECT r.id UNION SELECT c.id FROM run c JOIN tree ON c.parent_run_id = tree.id)
         SELECT SUM(s.cost_usd) AS cost, json_agg(DISTINCT s.handle->>'sessionId') FILTER (WHERE s.cost_usd IS NULL AND s.handle->>'sessionId' IS NOT NULL) AS unpriced FROM run_step s JOIN tree ON s.run_id = tree.id) t ON true
       WHERE r.workflow_id = $1 AND r.scope_kind = $2 AND r.scope_id = $3 ${page} ORDER BY r.started_at DESC, r.id DESC LIMIT $4`, params);
    const rows = raw.slice(0, limit).map((r) => ({ id: r.id, status: r.state, startedAt: r.started_at, finishedAt: r.finished_at, versionId: r.version_id, triggerKind: json<{ kind?: string } | null>(r.trigger_ref)?.kind ?? 'manual', parentRunId: r.parent_run_id, costUsd: r.cost === null ? null : Number(r.cost), unpricedSessions: json<string[] | null>(r.unpriced) ?? [], failure: r.failure }));
    return { rows, more: raw.length > limit };
  }

  async claimLease(id: string, owner: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const { changes } = await (await this.db()).run(`UPDATE run SET lease_owner = $2, lease_until = $3 WHERE id = $1 AND state NOT IN (${ENDED}) AND (lease_owner IS NULL OR lease_owner = $2 OR lease_until < $4)`, [id, owner, now + ttlMs, now]);
    return changes > 0;
  }

  async releaseLease(id: string, owner: string): Promise<void> {
    await (await this.db()).run('UPDATE run SET lease_owner = NULL, lease_until = NULL WHERE id = $1 AND lease_owner = $2', [id, owner]);
  }

  // Runs no live process holds: started or running with an expired lease.
  async orphans(): Promise<RunRow[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<RawRun>("SELECT * FROM run WHERE state IN ('pending', 'running') AND (lease_until IS NULL OR lease_until < $1)", [Date.now()])).map(runRow);
  }

  // Every other sweep query starts from a run that has not ended, so with none the sweep has nothing to look at.
  async anyOpen(): Promise<boolean> {
    if (!this.databases.exists()) return false;
    return (await (await this.db()).query(`SELECT 1 FROM run WHERE state NOT IN (${ENDED}) LIMIT 1`)).length > 0;
  }

  // Runs not ended whose engine is none of these: what is left behind when an engine is taken out.
  async openOf(engines: readonly string[]): Promise<RunRow[]> {
    if (!this.databases.exists()) return [];
    const marks = engines.map((_, i) => `$${i + 1}`).join(', ');
    return (await (await this.db()).query<RawRun>(`SELECT * FROM run WHERE adapter NOT IN (${marks}) AND state NOT IN (${ENDED})`, [...engines])).map(runRow);
  }

  // One transaction: the run's variables, steps, interrupts and events move together, and nothing is written to a run that ended.
  async commit(id: string, c: Commit): Promise<boolean> {
    const db = await this.db();
    const at = new Date().toISOString();
    let closed = 0;
    const done = await db.transaction(async (tx) => {
      const set: string[] = ['last_seq = last_seq'];
      const args: unknown[] = [id];
      const put = (column: string, value: unknown) => { args.push(value); set.push(`${column} = $${args.length}`); };
      if (c.vars !== undefined) {
        const text = dump(c.vars);
        if (text.length > this.stateMaxBytes) throw new Error(`The run holds ${Math.round(text.length / 1_000_000)} MB of state; at most ${Math.round(this.stateMaxBytes / 1_000_000)} MB are kept (ACC_WORKFLOW_STATE_MAX_BYTES). A step wrote more than that.`);
        put('vars', text);
      }
      if (c.status) put('state', c.status);
      if (c.finish) { put('state', c.finish.status); put('output', dump(c.finish.output)); put('failure', c.finish.failure === undefined ? null : cleanText(c.finish.failure)); put('finished_at', at); }
      const moved = await tx.query<{ last_seq: number; scope_kind: string; scope_id: string }>(`UPDATE run SET ${set.join(', ')} WHERE id = $1 AND state NOT IN (${ENDED}) RETURNING last_seq, scope_kind, scope_id`, args);
      if (!moved.length) return false;
      let seq = Number(moved[0].last_seq);
      for (const s of c.steps ?? []) {
        if (s.costUsd !== undefined && s.costUsd !== null) {
          const was = (await tx.query<{ cost_usd: number | null; started_at: string }>('SELECT cost_usd, started_at FROM run_step WHERE run_id = $1 AND visit = $2 AND attempt = $3', [id, s.visit, s.attempt]))[0];
          const delta = s.costUsd - Number(was?.cost_usd ?? 0);
          if (delta !== 0) await tx.run('INSERT INTO run_spend_month (scope_kind, scope_id, month, usd) VALUES ($1, $2, $3, $4) ON CONFLICT (scope_kind, scope_id, month) DO UPDATE SET usd = run_spend_month.usd + EXCLUDED.usd', [moved[0].scope_kind, moved[0].scope_id, (was?.started_at ?? at).slice(0, 7), delta]);
        }
        await tx.run(
          'INSERT INTO run_step (run_id, visit, attempt, node_id, state, input, output, handle, cost_usd, ms, error, started_at, tokens_in, tokens_out) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (run_id, visit, attempt) DO UPDATE SET state = EXCLUDED.state, output = COALESCE(EXCLUDED.output, run_step.output), handle = COALESCE(EXCLUDED.handle, run_step.handle), cost_usd = COALESCE(EXCLUDED.cost_usd, run_step.cost_usd), tokens_in = COALESCE(EXCLUDED.tokens_in, run_step.tokens_in), tokens_out = COALESCE(EXCLUDED.tokens_out, run_step.tokens_out), ms = COALESCE(EXCLUDED.ms, run_step.ms), error = EXCLUDED.error',
          [id, s.visit, s.attempt, s.nodeId, s.state, s.input === undefined ? null : dump(s.input), s.output === undefined ? null : dump(s.output), s.handle ? dump(s.handle) : null, s.costUsd ?? null, s.ms ?? null, s.error === undefined || s.error === null ? null : cleanText(s.error), at, s.tokens?.inputTokens ?? null, s.tokens?.outputTokens ?? null],
        );
      }
      for (const i of c.interrupts ?? []) {
        await tx.run('INSERT INTO run_interrupt (id, run_id, node_id, state, interrupt, due_at, created_at, awaits_run) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [i.id, id, i.nodeId, 'open', dump(i.interrupt), i.dueAt, at, i.interrupt.waits?.kind === 'run' ? i.interrupt.waits.runId : i.interrupt.waits?.kind === 'children' ? CHILDREN : null]);
      }
      for (const waitId of c.closeWaits ?? []) await tx.run("UPDATE run_interrupt SET state = 'answered' WHERE id = $1 AND state = 'open'", [waitId]);
      const events = [...(c.events ?? []), ...(c.finish ? [terminalEvent(c.finish)] : [])];
      for (const e of events) {
        seq += 1;
        await tx.run('INSERT INTO run_event (run_id, seq, at, event) VALUES ($1, $2, $3, $4)', [id, seq, at, dump(e)]);
      }
      if (events.length) await tx.run('UPDATE run SET last_seq = $2 WHERE id = $1', [id, seq]);
      // An ended run leaves no approval open, in the same transaction, so the Inbox never shows one for it.
      if (c.finish?.status === 'cancelled') await tx.run("UPDATE run_step SET state = 'cancelled' WHERE run_id = $1 AND state IN ('running', 'waiting')", [id]);
      else if (c.finish && c.finish.status !== 'finished') await tx.run("UPDATE run_step SET state = 'failed', error = $2 WHERE run_id = $1 AND state = 'running'", [id, c.finish.failure ?? 'Stopped with the run.']);
      if (c.finish) closed = (await tx.run("UPDATE run_interrupt SET state = 'expired' WHERE run_id = $1 AND state IN ('open', 'answering', 'delivery-failed')", [id])).changes;
      return true;
    });
    if (done && (c.interrupts?.some((i) => !i.interrupt.waits) || closed)) this.notify({ name: 'inbox-changed' });
    if (done && c.finish) {
      const run = await this.get(id);
      if (run) this.notify({ name: 'workflow-run-finished', runId: id, workflowId: run.workflowId, outcome: c.finish.status });
    }
    return done;
  }

  // Cancelled while an interrupt waits: the interrupt closes with the run.
  cancel(id: string, reason: string): Promise<boolean> { return this.commit(id, { finish: { status: 'cancelled', failure: reason } }); }

  async events(id: string, fromSeq: number, limit: number): Promise<EngineEvent[]> {
    if (!this.databases.exists()) return [];
    const rows = await (await this.db()).query<{ seq: number; at: string; event: unknown }>('SELECT seq, at, event FROM run_event WHERE run_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [id, fromSeq, limit]);
    return rows.map((r) => ({ seq: Number(r.seq), at: r.at, ...json<EngineEventBody>(r.event) }));
  }

  async steps(id: string): Promise<StepRow[]> {
    const rows = await (await this.db()).query<{ visit: number; attempt: number; node_id: string; state: string; cost_usd: number | null; ms: number | null; error: string | null; cap_usd: string | null }>("SELECT visit, attempt, node_id, state, cost_usd, ms, error, handle->>'capUsd' AS cap_usd FROM run_step WHERE run_id = $1 ORDER BY visit, attempt", [id]);
    return rows.map((r) => ({ visit: Number(r.visit), attempt: Number(r.attempt), nodeId: r.node_id, state: r.state, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), ms: r.ms === null ? null : Number(r.ms), error: r.error, capUsd: r.cap_usd === null || r.cap_usd === undefined ? null : Number(r.cap_usd) }));
  }

  async traceSteps(id: string, page: { after?: { visit: number; attempt: number }; limit?: number } = {}): Promise<(StepRow & { startedAt: string; sessionId: string | null; tokens: { input: number; output: number } | null; personaId?: string; received?: RuntimeStepHandle['received']; resumed?: boolean })[]> {
    if (!this.databases.exists()) return [];
    const args: unknown[] = [id];
    let more = '';
    if (page.after) { args.push(page.after.visit, page.after.attempt); more = ' AND (visit, attempt) > ($2, $3)'; }
    if (page.limit !== undefined) args.push(page.limit);
    const rows = await (await this.db()).query<{ visit: number; attempt: number; node_id: string; state: string; cost_usd: number | null; ms: number | null; error: string | null; started_at: string; handle: unknown; tokens_in: number | null; tokens_out: number | null }>(`SELECT visit, attempt, node_id, state, cost_usd, ms, error, started_at, handle, tokens_in, tokens_out FROM run_step WHERE run_id = $1${more} ORDER BY visit, attempt${page.limit === undefined ? '' : ` LIMIT $${args.length}`}`, args);
    return rows.map((r) => ({ visit: Number(r.visit), attempt: Number(r.attempt), nodeId: r.node_id, state: r.state, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), ms: r.ms === null ? null : Number(r.ms), error: r.error, startedAt: r.started_at, ...handleFacts(json<RuntimeStepHandle | null>(r.handle)), tokens: r.tokens_in === null && r.tokens_out === null ? null : { input: Number(r.tokens_in ?? 0), output: Number(r.tokens_out ?? 0) } }));
  }

  // Sums over every step of the run, so a trace that shows one page still totals the whole run. Steps backed by a session are listed for the caller to price.
  async stepTotals(id: string): Promise<{ count: number; ms: number; costUsd: number | null; unpriced: number; tokens: { input: number; output: number } | null; sessions: { sessionId: string; hasCost: boolean; hasTokens: boolean }[] }> {
    if (!this.databases.exists()) return { count: 0, ms: 0, costUsd: null, unpriced: 0, tokens: null, sessions: [] };
    const db = await this.db();
    const t = (await db.query<{ n: number; ms: number | null; cost: number | null; unpriced: number; tin: number | null; tout: number | null; tokened: number }>(`SELECT COUNT(*) AS n, SUM(ms) AS ms, SUM(cost_usd) AS cost, COUNT(*) FILTER (WHERE (state = 'done' OR (state = 'failed' AND error LIKE '${UNKNOWN_SPEND}%')) AND cost_usd IS NULL) AS unpriced, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout, COUNT(*) FILTER (WHERE tokens_in IS NOT NULL OR tokens_out IS NOT NULL) AS tokened FROM run_step WHERE run_id = $1`, [id]))[0];
    const held = await db.query<{ sid: string; cost_usd: number | null; tokens_in: number | null; tokens_out: number | null }>("SELECT handle->>'sessionId' AS sid, cost_usd, tokens_in, tokens_out FROM run_step WHERE run_id = $1 AND handle->>'sessionId' IS NOT NULL AND (cost_usd IS NULL OR (tokens_in IS NULL AND tokens_out IS NULL))", [id]);
    return {
      count: Number(t?.n ?? 0), ms: Number(t?.ms ?? 0), costUsd: t?.cost === null || t?.cost === undefined ? null : Number(t.cost), unpriced: Number(t?.unpriced ?? 0),
      tokens: Number(t?.tokened ?? 0) ? { input: Number(t?.tin ?? 0), output: Number(t?.tout ?? 0) } : null,
      sessions: held.map((r) => ({ sessionId: r.sid, hasCost: r.cost_usd !== null, hasTokens: r.tokens_in !== null || r.tokens_out !== null })),
    };
  }

  // The session of the node's latest finished step in this run only, or null.
  async stepSession(id: string, nodeId: string): Promise<string | null> {
    const rows = await (await this.db()).query<{ sid: string | null }>("SELECT handle->>'sessionId' AS sid FROM run_step WHERE run_id = $1 AND node_id = $2 AND state = 'done' ORDER BY visit DESC, attempt DESC LIMIT 1", [id, nodeId]);
    return rows[0]?.sid ?? null;
  }

  async sessionIds(id: string): Promise<string[]> {
    const rows = await (await this.db()).query<{ sid: string }>("WITH RECURSIVE tree(id) AS (SELECT $1::text UNION SELECT r.id FROM run r JOIN tree t ON r.parent_run_id = t.id) SELECT DISTINCT x.sid FROM run_step s JOIN tree t ON s.run_id = t.id CROSS JOIN LATERAL (SELECT s.handle->>'sessionId' AS sid UNION ALL SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.handle->'earlier') = 'array' THEN s.handle->'earlier' ELSE '[]'::jsonb END)) x WHERE x.sid IS NOT NULL", [id]);
    return rows.map((r) => r.sid);
  }

  // The latest step of every node plus the last `tail` visits: what a run view needs without every step of a long run.
  async stateSteps(id: string, tail: number): Promise<StepRow[]> {
    const db = await this.db();
    const top = Number((await db.query<{ top: number | null }>('SELECT MAX(visit) AS top FROM run_step WHERE run_id = $1', [id]))[0]?.top ?? 0);
    const rows = await db.query<{ visit: number; attempt: number; node_id: string; state: string; cost_usd: number | null; ms: number | null; error: string | null }>(
      'SELECT s.visit, s.attempt, s.node_id, s.state, s.cost_usd, s.ms, s.error FROM run_step s WHERE s.run_id = $1 AND (s.visit > $2 OR (s.visit, s.attempt) = (SELECT t.visit, t.attempt FROM run_step t WHERE t.run_id = s.run_id AND t.node_id = s.node_id ORDER BY t.visit DESC, t.attempt DESC LIMIT 1)) ORDER BY s.visit, s.attempt', [id, top - tail]);
    return rows.map((r) => ({ visit: Number(r.visit), attempt: Number(r.attempt), nodeId: r.node_id, state: r.state, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), ms: r.ms === null ? null : Number(r.ms), error: r.error }));
  }

  async stepAt(id: string, visit: number, state: string): Promise<StepRow | null> {
    const r = (await (await this.db()).query<{ visit: number; attempt: number; node_id: string; state: string; cost_usd: number | null; ms: number | null; error: string | null }>('SELECT visit, attempt, node_id, state, cost_usd, ms, error FROM run_step WHERE run_id = $1 AND visit = $2 AND state = $3 ORDER BY attempt DESC LIMIT 1', [id, visit, state]))[0];
    return r ? { visit: Number(r.visit), attempt: Number(r.attempt), nodeId: r.node_id, state: r.state, costUsd: r.cost_usd === null ? null : Number(r.cost_usd), ms: r.ms === null ? null : Number(r.ms), error: r.error } : null;
  }

  // Finished runs older than the cutoff, a batch at a time. A run still going, or a child whose parent still goes, is never touched.
  async pruneFinished(before: string, limit: number): Promise<number> {
    if (!this.databases.exists()) return 0;
    const gone = await (await this.db()).query<{ id: string }>(`DELETE FROM run WHERE id IN (SELECT r.id FROM run r WHERE r.state IN (${ENDED}) AND r.finished_at IS NOT NULL AND r.finished_at < $1 AND (r.parent_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM run p WHERE p.id = r.parent_run_id AND p.state NOT IN (${ENDED}))) ORDER BY r.finished_at LIMIT $2) RETURNING id`, [before, limit]);
    if (gone.length) this.removed(gone.map((r) => r.id));
    return gone.length;
  }

  async childRuns(runId: string, limit: number): Promise<{ id: string; workflowId: string; status: RunStatus; startedAt: string; finishedAt: string | null; parentNodeId: string | null }[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ id: string; workflow_id: string; state: RunStatus; started_at: string; finished_at: string | null; parent_node_id: string | null }>('SELECT id, workflow_id, state, started_at, finished_at, parent_node_id FROM run WHERE parent_run_id = $1 ORDER BY started_at, id LIMIT $2', [runId, limit])).map((r) => ({ id: r.id, workflowId: r.workflow_id, status: r.state, startedAt: r.started_at, finishedAt: r.finished_at, parentNodeId: r.parent_node_id ?? null }));
  }

  // What the latest finished step before this node's waiting step wrote.
  async previousOutput(runId: string, nodeId: string): Promise<Record<string, unknown> | null> {
    if (!this.databases.exists()) return null;
    const row = (await (await this.db()).query<{ output: unknown }>("SELECT output FROM run_step WHERE run_id = $1 AND state = 'done' AND output IS NOT NULL AND visit < COALESCE((SELECT MAX(visit) FROM run_step WHERE run_id = $1 AND node_id = $2 AND state = 'waiting'), 2147483647) ORDER BY visit DESC LIMIT 1", [runId, nodeId]))[0];
    const out = row ? json<unknown>(row.output) : null;
    return out && typeof out === 'object' ? (out as Record<string, unknown>) : null;
  }

  // A month start reads the running counter; any other start sums the steps.
  async monthSpend(scope: Scope, since: string): Promise<number> {
    if (!this.databases.exists()) return 0;
    const db = await this.db();
    if (MONTH_START.test(since)) {
      const row = (await db.query<{ total: number | null }>('SELECT COALESCE(SUM(usd), 0) AS total FROM run_spend_month WHERE scope_kind = $1 AND scope_id = $2 AND month >= $3', [scope.kind, scope.id, since.slice(0, 7)]))[0];
      return Number(row?.total ?? 0);
    }
    const row = (await db.query<{ total: number | null }>('SELECT COALESCE(SUM(s.cost_usd), 0) AS total FROM run_step s JOIN run r ON r.id = s.run_id WHERE r.scope_kind = $1 AND r.scope_id = $2 AND s.started_at >= $3', [scope.kind, scope.id, since]))[0];
    return Number(row?.total ?? 0);
  }

  // Runs that carry a reserve (background work): their priced steps, or the reserve while a step is still unpriced or under way.
  async reservedSpend(scope: Scope, since: string, projectId?: string): Promise<number> {
    if (!this.databases.exists()) return 0;
    const args: unknown[] = [scope.kind, scope.id, since];
    if (projectId) args.push(projectId);
    const row = (await (await this.db()).query<{ total: number | null }>(
      `SELECT COALESCE(SUM(COALESCE(${PRICED_SUM}, r.reserve_usd)), 0) AS total FROM run r WHERE r.scope_kind = $1 AND r.scope_id = $2 AND r.reserve_usd IS NOT NULL AND r.started_at >= $3${projectId ? ' AND r.project_id = $4' : ''}`,
      args,
    ))[0];
    return Number(row?.total ?? 0);
  }

  async scheduledSpend(scope: Scope, since: string): Promise<number> {
    if (!this.databases.exists()) return 0;
    const row = (await (await this.db()).query<{ total: number | null }>('SELECT COALESCE(SUM(s.cost_usd), 0) AS total FROM run r JOIN run_step s ON s.run_id = r.id WHERE r.scope_kind = $1 AND r.scope_id = $2 AND r.schedule_root_at >= $3', [scope.kind, scope.id, since]))[0];
    return Number(row?.total ?? 0);
  }

  async recentReserved(scope: Scope, limit: number): Promise<ReservedRun[]> {
    if (!this.databases.exists()) return [];
    const rows = await (await this.db()).query<{ id: string; project_id: string | null; trigger_ref: unknown; state: RunStatus; failure: string | null; started_at: string; finished_at: string | null; priced: number | null; reserve_usd: number }>(
      `SELECT r.id, r.project_id, r.trigger_ref, r.state, r.failure, r.started_at, r.finished_at, r.reserve_usd, ${PRICED_SUM} AS priced FROM run r WHERE r.scope_kind = $1 AND r.scope_id = $2 AND r.reserve_usd IS NOT NULL ORDER BY r.started_at DESC LIMIT $3`,
      [scope.kind, scope.id, limit],
    );
    return rows.map((r) => ({ id: r.id, projectId: r.project_id, trigger: json<{ id?: string | null } | null>(r.trigger_ref)?.id ?? null, status: r.state, failure: r.failure, startedAt: r.started_at, finishedAt: r.finished_at, spentUsd: Number(r.priced ?? r.reserve_usd), priced: r.priced !== null }));
  }

  async interrupt(id: string): Promise<InterruptRow | null> {
    if (!this.databases.exists()) return null;
    const row = (await (await this.db()).query<RawInterrupt>('SELECT * FROM run_interrupt WHERE id = $1', [id]))[0];
    return row ? interruptRow(row) : null;
  }

  async interruptsOf(runId: string, state?: InterruptState): Promise<InterruptRow[]> {
    if (!this.databases.exists()) return [];
    const db = await this.db();
    const rows = state
      ? await db.query<RawInterrupt>('SELECT * FROM run_interrupt WHERE run_id = $1 AND state = $2 ORDER BY created_at', [runId, state])
      : await db.query<RawInterrupt>('SELECT * FROM run_interrupt WHERE run_id = $1 ORDER BY created_at', [runId]);
    return rows.map(interruptRow);
  }

  // Oldest first; a page ends where the cursor of the next one begins.
  async openIn(scope: Scope, page: { limit?: number; after?: { createdAt: string; id: string } } = {}): Promise<(InterruptRow & { workflowId: string; versionId: string })[]> {
    if (!this.databases.exists()) return [];
    const args: unknown[] = [scope.kind, scope.id];
    let more = '';
    if (page.after) { args.push(page.after.createdAt, page.after.id); more = ' AND (i.created_at, i.id) > ($3, $4)'; }
    if (page.limit !== undefined) args.push(page.limit);
    const rows = await (await this.db()).query<RawInterrupt & { workflow_id: string; version_id: string }>(`SELECT i.*, r.workflow_id, r.version_id FROM run_interrupt i JOIN run r ON r.id = i.run_id WHERE r.scope_kind = $1 AND r.scope_id = $2 AND i.state IN ('open', 'delivery-failed') AND i.interrupt->'waits' IS NULL${more} ORDER BY i.created_at, i.id${page.limit === undefined ? '' : ` LIMIT $${args.length}`}`, args);
    return rows.map((r) => ({ ...interruptRow(r), workflowId: r.workflow_id, versionId: r.version_id }));
  }

  // Runs parked on a run that has since ended, for a sweep after a restart or a missed event.
  async waitersOfEnded(): Promise<string[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ run_id: string }>(`SELECT DISTINCT i.run_id FROM run_interrupt i JOIN run c ON c.id = i.awaits_run WHERE i.state = 'open' AND c.state IN (${ENDED})`)).map((r) => r.run_id);
  }

  // Runs parked on the children they started, where one ended after the wait began.
  async parentsOfEndedChildren(): Promise<string[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ run_id: string }>(`SELECT DISTINCT i.run_id FROM run_interrupt i JOIN run c ON c.parent_run_id = i.run_id WHERE i.state = 'open' AND i.awaits_run = '${CHILDREN}' AND c.state IN (${ENDED}) AND c.finished_at > i.created_at`)).map((r) => r.run_id);
  }

  // Runs still parked on an interrupt that was answered: the process stopped after the answer was kept and before the run took it.
  async parkedOnAnswered(): Promise<string[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ id: string }>("SELECT DISTINCT r.id FROM run r JOIN run_interrupt i ON i.run_id = r.id WHERE r.state = 'waiting' AND i.state IN ('answering', 'answered') AND jsonb_exists(r.vars->'parked', i.id)")).map((r) => r.id);
  }

  async childrenOf(runId: string): Promise<{ id: string; status: RunStatus }[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ id: string; state: RunStatus }>('SELECT id, state FROM run WHERE parent_run_id = $1', [runId])).map((r) => ({ id: r.id, status: r.state }));
  }

  // The choice an AI router recorded for this visit of its node, so a replay never asks the model again.
  // The exit each step chose, by node and visit.
  async exits(runId: string): Promise<Map<string, string>> {
    if (!this.databases.exists()) return new Map();
    const rows = await (await this.db()).query<{ event: unknown }>("SELECT event FROM run_event WHERE run_id = $1 AND event->>'kind' = 'route' ORDER BY seq", [runId]);
    return new Map(rows.map((r) => json<EngineEventBody>(r.event)).flatMap((e) => (e.kind === 'route' ? [[`${e.nodeId}:${e.visit}`, e.case] as [string, string]] : [])));
  }

  async routeChoice(runId: string, nodeId: string, visit: number): Promise<{ case: string; reason: string; costUsd: number | null } | null> {
    if (!this.databases.exists()) return null;
    const rows = await (await this.db()).query<{ event: unknown }>("SELECT event FROM run_event WHERE run_id = $1 AND event->>'kind' = 'route' ORDER BY seq", [runId]);
    for (const r of rows) {
      const e = json<EngineEventBody>(r.event);
      if (e.kind === 'route' && e.nodeId === nodeId && e.visit === visit) return { case: e.case, reason: e.reason, costUsd: e.costUsd };
    }
    return null;
  }

  async waitersOf(runId: string): Promise<string[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<{ run_id: string }>("SELECT DISTINCT run_id FROM run_interrupt WHERE awaits_run = $1 AND state = 'open'", [runId])).map((r) => r.run_id);
  }

  // The one place a decision is accepted: exactly one caller changes the row, and only an open one (or one whose delivery failed).
  async claimInterrupt(id: string, decision: InterruptDecision): Promise<boolean> {
    const { changes } = await (await this.db()).run("UPDATE run_interrupt SET state = 'answering', decision = $2, answered_by = $3 WHERE id = $1 AND state IN ('open', 'delivery-failed')", [id, dump(decision), decision.by]);
    return changes > 0;
  }

  // An answer cut off by a stopped process: handed back to the person, who answers again.
  async releaseAnswering(): Promise<number> {
    if (!this.databases.exists()) return 0;
    const { changes } = await (await this.db()).run("UPDATE run_interrupt SET state = 'delivery-failed' WHERE state = 'answering'");
    if (changes) this.notify({ name: 'inbox-changed' });
    return changes;
  }

  async settleInterrupt(id: string, state: 'answered' | 'delivery-failed'): Promise<void> {
    await (await this.db()).run("UPDATE run_interrupt SET state = $2 WHERE id = $1 AND state = 'answering'", [id, state]);
    this.notify({ name: 'inbox-changed' });
  }

  async dueInterrupts(now: number): Promise<InterruptRow[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<RawInterrupt>("SELECT * FROM run_interrupt WHERE state = 'open' AND due_at IS NOT NULL AND due_at < $1", [now])).map(interruptRow);
  }

  async expireInterrupt(id: string): Promise<boolean> {
    const { changes } = await (await this.db()).run("UPDATE run_interrupt SET state = 'expired' WHERE id = $1 AND state = 'open'", [id]);
    if (changes) this.notify({ name: 'inbox-changed' });
    return changes > 0;
  }
}
