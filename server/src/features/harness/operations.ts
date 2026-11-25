import { randomUUID } from 'node:crypto';
import type { HarnessReport, Operation, OperationName } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { classifyOperation } from './status.ts';
import { OPERATIONS, parseJsonOutput, parseReport, runWorkflow } from './workflow.ts';

export type OperationRecord = Operation;

export interface CachedReport { report: HarnessReport | null; at: string | null; error: string | null }

// What other features read: the last harness report of a project, never a way to run anything.
export interface ReportSource { report(projectId: string): CachedReport }

export class OperationRunner implements ReportSource {
  private readonly config: Config;
  private readonly records = new Map<string, OperationRecord[]>();
  private readonly running = new Map<string, { record: OperationRecord; abort: AbortController; done: Promise<OperationRecord> }>();
  private readonly reports = new Map<string, CachedReport>();

  constructor(config: Config) { this.config = config; }

  report(projectId: string): CachedReport { return this.reports.get(projectId) ?? { report: null, at: null, error: null }; }

  history(projectId: string): OperationRecord[] { return [...(this.records.get(projectId) ?? [])]; }

  get(id: string): OperationRecord | undefined {
    for (const list of this.records.values()) { const r = list.find((x) => x.id === id); if (r) return r; }
    return undefined;
  }

  // One run per project and operation: a second click joins the run in flight instead of starting it twice.
  start(projectId: string, root: string, op: OperationName): { record: OperationRecord; joined: boolean; done: Promise<OperationRecord> } {
    const key = `${projectId}:${op}`;
    const inFlight = this.running.get(key);
    if (inFlight) return { record: inFlight.record, joined: true, done: inFlight.done };

    const record: OperationRecord = {
      id: randomUUID(), projectId, op, label: OPERATIONS[op].label, status: 'running', message: 'Running…',
      startedAt: new Date().toISOString(), endedAt: null, durationMs: null, exitCode: null, stdout: '', stderr: '', truncated: false, json: null,
    };
    const list = this.records.get(projectId) ?? [];
    list.unshift(record);
    list.splice(this.config.operationHistory);
    this.records.set(projectId, list);

    const abort = new AbortController();
    const done = runWorkflow(this.config, root, op, abort.signal).then((result) => {
      try {
        const verdict = classifyOperation(op, result, this.config.pwsh);
        Object.assign(record, {
          status: verdict.status, message: verdict.message, endedAt: new Date().toISOString(), durationMs: result.durationMs,
          exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, truncated: result.truncated,
          json: OPERATIONS[op].json ? parseJsonOutput(result.stdout) ?? null : null,
        });
        if (op === 'report') this.storeReport(projectId, record);
      } catch (error) {
        Object.assign(record, { status: 'error', message: `The bridge could not record this run: ${(error as Error).message}`, endedAt: new Date().toISOString() });
      }
      return record;
    }).finally(() => this.running.delete(key));
    this.running.set(key, { record, abort, done });
    return { record, joined: false, done };
  }

  cancel(id: string): boolean {
    for (const entry of this.running.values()) {
      if (entry.record.id === id) { entry.abort.abort(); return true; }
    }
    return false;
  }

  cancelAll(): void { for (const entry of this.running.values()) entry.abort.abort(); }

  private storeReport(projectId: string, record: OperationRecord): void {
    const previous = this.report(projectId);
    // exit 1 still prints the report: doctor errors are content, not a failed read.
    if (record.status === 'passed' || record.status === 'failed') {
      try {
        this.reports.set(projectId, { report: parseReport(record.stdout), at: record.endedAt, error: null });
        return;
      } catch (error) {
        this.reports.set(projectId, { report: previous.report, at: previous.at, error: (error as Error).message });
        return;
      }
    }
    this.reports.set(projectId, { report: previous.report, at: previous.at, error: record.message + (record.stderr ? ` ${record.stderr.trim().slice(0, 500)}` : '') });
  }
}
