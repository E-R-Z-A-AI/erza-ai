import { createHash, randomUUID } from 'node:crypto';
import { ANSWER_MARKS, type AnswerMark, type AnswerRecord, type AnswerRouteSummary, type AnswerSummary } from '../../../../contracts/personal.ts';
import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { ANSWER_RECORD_MIGRATIONS } from './records-migrations.ts';

export interface RecordScope { actorId: string; scopeId: string }
export interface RecordLimits { evalAskedAgainMs: number; evalRecordDays: number }
interface Row { id: string; route: string; latency_ms: number; tokens: number | null; sources: unknown; mark: AnswerMark | null; asked_again_ms: number | null; at: string }

const DAY_MS = 86_400_000;
const hashOf = (question: string) => createHash('sha256').update(question.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
const toRecord = (r: Row): AnswerRecord => ({ id: r.id, route: r.route, latencyMs: r.latency_ms, tokens: r.tokens, sources: (typeof r.sources === 'string' ? JSON.parse(r.sources) : r.sources) as string[], mark: r.mark, askedAgainWithinMs: r.asked_again_ms });
const median = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0;

// What was asked and how it went, never the text of either: the marks and repeats tell which routes and sources help.
export class AnswerRecords {
  private readonly databases: DatabaseProviders;
  private readonly limits: RecordLimits;
  private ready: Promise<Database> | null = null;

  constructor(databases: DatabaseProviders, limits: RecordLimits) { this.databases = databases; this.limits = limits; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'answer-record', ANSWER_RECORD_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async record(question: string, answer: Omit<AnswerRecord, 'id' | 'mark' | 'askedAgainWithinMs'>, who: RecordScope, now = Date.now()): Promise<string> {
    const db = await this.db();
    const hash = hashOf(question);
    const earlier = (await db.query<{ id: string; at: string }>('SELECT id, at FROM answer_record WHERE scope_id = $1 AND actor_id = $2 AND question_hash = $3 AND asked_again_ms IS NULL ORDER BY at DESC LIMIT 1', [who.scopeId, who.actorId, hash]))[0];
    const gap = earlier ? now - new Date(earlier.at).getTime() : null;
    if (earlier && gap !== null && gap <= this.limits.evalAskedAgainMs) await db.run('UPDATE answer_record SET asked_again_ms = $1 WHERE id = $2', [gap, earlier.id]);
    const id = randomUUID();
    await db.run('INSERT INTO answer_record (id, actor_id, scope_id, route, latency_ms, tokens, sources, question_hash, mark, asked_again_ms, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, $9)',
      [id, who.actorId, who.scopeId, answer.route, Math.round(answer.latencyMs), answer.tokens, JSON.stringify(answer.sources), hash, new Date(now).toISOString()]);
    await db.run('DELETE FROM answer_record WHERE at < $1', [new Date(now - this.limits.evalRecordDays * DAY_MS).toISOString()]);
    return id;
  }

  async mark(id: string, mark: AnswerMark, who: RecordScope): Promise<boolean> {
    if (!ANSWER_MARKS.includes(mark)) return false;
    return (await (await this.db()).run('UPDATE answer_record SET mark = $1 WHERE id = $2 AND scope_id = $3 AND actor_id = $4', [mark, id, who.scopeId, who.actorId])).changes > 0;
  }

  async list(who: RecordScope): Promise<AnswerRecord[]> {
    if (!this.databases.exists()) return [];
    return (await (await this.db()).query<Row>('SELECT * FROM answer_record WHERE scope_id = $1 AND actor_id = $2 ORDER BY at', [who.scopeId, who.actorId])).map(toRecord);
  }

  async summary(who: RecordScope): Promise<AnswerSummary> {
    const all = await this.list(who);
    const byRoute = new Map<string, AnswerRecord[]>();
    for (const r of all) byRoute.set(r.route, [...(byRoute.get(r.route) ?? []), r]);
    const routes = [...byRoute].map(([route, rows]): AnswerRouteSummary => ({
      route, answers: rows.length, medianLatencyMs: median(rows.map((r) => r.latencyMs)),
      marked: Object.fromEntries(ANSWER_MARKS.map((m) => [m, rows.filter((r) => r.mark === m).length])) as AnswerRouteSummary['marked'],
      askedAgain: rows.filter((r) => r.askedAgainWithinMs !== null).length,
    })).sort((a, b) => a.route.localeCompare(b.route));
    return { answers: all.length, unmarked: all.filter((r) => r.mark === null).length, askedAgain: all.filter((r) => r.askedAgainWithinMs !== null).length, askedAgainWindowMs: this.limits.evalAskedAgainMs, routes };
  }
}
