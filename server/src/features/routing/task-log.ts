import fs from 'node:fs';
import path from 'node:path';
import type { FailureKind, OutcomeSignal, ResultEvent, RoutingStamp, SessionRecord, WorkSource } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';

// One row per finished turn: what was chosen, why, and how it ended. Later routing, escalation and cost reports are
// measured from this, so a figure no runtime reported stays null and never reads as zero.
export interface TaskLogRow {
  at: string; sessionId: string; projectId: string; turn: number;
  runtime: string; profileId: string | null; model: string | null; mode: string;
  unattended: boolean; scheduleId: string | null; parentId: string | null;
  auto: { kind: string; picked: string | null; reason: string; overridden: boolean } | null;
  outcome: string; durationMs: number | null; costUsd: number | null; inputTokens: number | null; outputTokens: number | null;
  approvals: { asked: number; allowed: number; denied: number; byErza: number };
  routing: RoutingStamp | null; source: WorkSource | null; failureKind: FailureKind | null;
}

export interface OutcomeRow { kind: 'outcome'; at: string; sessionId: string; signal: OutcomeSignal; detail: string }

export function failureOf(r: SessionRecord, isLimit: (text: string) => boolean): FailureKind | null {
  if (r.status === 'cancelled') return 'cancelled';
  if (r.status === 'limited') return r.events.findLast((e): e is ResultEvent => e.kind === 'result' && e.turn === r.turn)?.limit === 'budget' ? 'budget' : 'limit';
  if (r.status !== 'failed') return null;
  const turn = r.events.filter((e) => e.turn === r.turn);
  if (turn.some((e) => e.kind === 'error' && isLimit(e.message))) return 'limit';
  return turn.some((e) => e.kind === 'result' || (e.kind === 'tool' && e.phase === 'call')) ? 'work' : 'start';
}

export interface PlanLogRow {
  kind: 'plan'; at: string; planId: string; projectId: string; outcome: string;
  steps: number; stepsDone: number; tries: number; costUsd: number | null; sessionIds: string[];
}

export function taskRow(r: SessionRecord, isLimit: (text: string) => boolean = () => false): TaskLogRow {
  const turn = r.events.filter((e) => e.turn === r.turn);
  const result = turn.findLast((e): e is ResultEvent => e.kind === 'result');
  const decided = turn.filter((e) => e.kind === 'approval' && e.state !== 'pending') as Extract<SessionRecord['events'][number], { kind: 'approval' }>[];
  const first = turn[0]?.at;
  const last = turn.at(-1)?.at;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    at: last ?? r.updatedAt, sessionId: r.id, projectId: r.projectId, turn: r.turn,
    runtime: r.provider, profileId: r.profileId ?? null, model: r.model ?? null, mode: r.mode,
    unattended: r.unattended === true, scheduleId: r.scheduleId ?? null, parentId: r.parentId ?? null,
    auto: r.auto ? { kind: r.auto.kind, picked: r.auto.agentId, reason: r.auto.reason, overridden: r.auto.overridden } : null,
    outcome: r.status,
    durationMs: num(result?.durationMs) ?? (first && last ? Date.parse(last) - Date.parse(first) : null),
    costUsd: num(result?.costUsd), inputTokens: num(result?.usage?.input_tokens), outputTokens: num(result?.usage?.output_tokens),
    approvals: {
      asked: decided.length,
      allowed: decided.filter((e) => e.state === 'allowed').length,
      denied: decided.filter((e) => e.state !== 'allowed').length,
      byErza: decided.filter((e) => e.decidedBy).length,
    },
    routing: r.routing ?? null, source: r.routing?.source ?? null, failureKind: failureOf(r, isLimit),
  };
}

// Append-only JSON lines in the data folder; when the file passes its size limit it becomes `.1` and a new one starts.
export class TaskLog {
  private readonly file: string;
  private readonly maxBytes: number;
  private readonly enabled: boolean;
  private isLimit: (text: string) => boolean = () => false;

  constructor(config: Config) {
    this.file = path.join(config.dataDir, config.taskLogFile);
    this.maxBytes = config.taskLogMaxBytes;
    this.enabled = config.taskLog;
  }

  limitWith(isLimit: (text: string) => boolean): void { this.isLimit = isLimit; }

  record(r: SessionRecord): void { this.append(taskRow(r, this.isLimit)); }

  outcome(sessionId: string, signal: OutcomeSignal, detail = ''): void { this.append({ kind: 'outcome', at: new Date().toISOString(), sessionId, signal, detail }); }

  private append(row: TaskLogRow | PlanLogRow | OutcomeRow): void {
    if (!this.enabled) return;
    try {
      if (fs.existsSync(this.file) && fs.statSync(this.file).size >= this.maxBytes) fs.renameSync(this.file, `${this.file}.1`);
      fs.appendFileSync(this.file, `${JSON.stringify(row)}
`);
    } catch (error) {
      console.warn(`Task log: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  recordPlan(row: PlanLogRow): void { this.append(row); }

  read(all = false): TaskLogRow[] {
    return this.lines(all).flatMap((row) => ('kind' in row ? [] : [{ ...row, routing: (row as TaskLogRow).routing ?? null, source: (row as TaskLogRow).source ?? null, failureKind: (row as TaskLogRow).failureKind ?? null } as TaskLogRow]));
  }

  readOutcomes(): OutcomeRow[] { return this.lines(true).filter((r): r is OutcomeRow => 'kind' in r && r.kind === 'outcome'); }

  private lines(all: boolean): (TaskLogRow | PlanLogRow | OutcomeRow)[] {
    const parse = (file: string) => {
      try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line) as TaskLogRow | PlanLogRow | OutcomeRow]; } catch { return []; } }); } catch { return []; }
    };
    return [...(all ? parse(`${this.file}.1`) : []), ...parse(this.file)];
  }
}
