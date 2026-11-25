import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { isActiveSession, type SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isSensitive } from '../artifacts/index.ts';
import { commandSink, type DataGuard } from '../data-guard/index.ts';
import { riskFlags } from '../routing/index.ts';
import { screenRequest, type WrittenPaths } from '../sessions/index.ts';
import type { ActionRequest, ExecutorReceipt, ExecutorResponse, PolicyDecision } from './contract.ts';
import { decide, type PolicyPorts } from './policy.ts';
import { ExecutorReceipts, summarize } from './receipts.ts';
import { REFUSED, type Git } from '../isolation/index.ts';
import { sandboxProblem } from '../../shared/docker.ts';
import { contain, execute } from './runner.ts';

export interface ExecutorDeps {
  config: Config;
  audit: Audit;
  session: (id: string) => { record: SessionRecord; guard: DataGuard; written: WrittenPaths } | undefined;
  // The session's separate worktree, or null.
  sandbox: (sessionId: string) => string | null;
  // Null when the container sandbox can run commands now.
  sandboxProblem?: () => Promise<string | null>;
  // Host git for the session's worktree: checks the gitdir and runs nothing the worktree holds.
  git: (sessionId: string) => Git | null;
  // The project's own additions to the unattended allowlist.
  unattendedAllow?: (projectId: string) => string[];
}

export type ActionInput = { cwd?: string } & (
  | { kind: 'command'; command: string }
  | { kind: 'write'; path: string; content: string }
  | { kind: 'edit'; path: string; search: string; replace: string }
);

const refusedGit: Git = async () => ({ outcome: 'spawn-error', exitCode: null, stdout: '', stderr: '', durationMs: 0, truncated: false, error: `${REFUSED}no worktree record` });

const taskText = (r: SessionRecord): string => r.events.find((e) => e.kind === 'prompt')?.text ?? r.title;

// Policy, then the sandbox, then a receipt, one action at a time per session so changed files are told apart.
export class Executor {
  private readonly deps: ExecutorDeps;
  private readonly receipts: ExecutorReceipts;
  private readonly lanes = new Map<string, Promise<unknown>>();

  constructor(deps: ExecutorDeps) {
    this.deps = deps;
    this.receipts = new ExecutorReceipts(deps.config, deps.audit);
  }

  act(sessionId: string, input: ActionInput): Promise<ExecutorResponse> {
    const found = this.deps.session(sessionId);
    if (!found) throw new HttpError('No such session.', 404);
    const { record } = found;
    if (!this.deps.config.executorUnattended || record.unattended !== true) throw new HttpError('The executor serves unattended sessions only, and only while ACC_EXECUTOR_UNATTENDED is on.', 403);
    if (!isActiveSession(record.status)) throw new HttpError('This session is not running.', 409);
    const turn = (this.lanes.get(sessionId) ?? Promise.resolve()).then(() => this.perform(sessionId, input), () => this.perform(sessionId, input));
    const lane = turn.then(() => {}, () => {});
    this.lanes.set(sessionId, lane);
    void lane.then(() => { if (this.lanes.get(sessionId) === lane) this.lanes.delete(sessionId); });
    return turn;
  }

  private async perform(sessionId: string, input: ActionInput): Promise<ExecutorResponse> {
    const { config } = this.deps;
    const { record, guard, written } = this.deps.session(sessionId)!;
    const { cwd, ...rest } = input;
    const req: ActionRequest = Object.freeze({ ...rest, actionId: randomUUID(), sessionId, projectId: record.projectId, cwd: path.resolve(record.root, cwd ?? '.') });
    const sandbox = this.deps.sandbox(sessionId);
    const startedAt = new Date().toISOString();
    this.receipts.requested(req);
    const isolation = { mode: config.executorSandbox, problem: config.executorSandbox === 'docker' ? await (this.deps.sandboxProblem ?? (() => sandboxProblem(config)))() : null };
    const ports: PolicyPorts = {
      sandbox, isolation, unattended: true, readOnly: config.executorReadOnlyModes.includes(record.mode), contain,
      screen: (tool, summary, detail) => screenRequest(tool, summary, detail, record.root, config, { strict: true, gate: { written, cwd: req.cwd, extra: this.deps.unattendedAllow?.(record.projectId) ?? [] } }),
      sensitive: (p) => isSensitive(p.split(path.sep).join('/')),
      data: (call) => guard.screen('executor', call, true)?.reason ?? null,
      sink: (command) => commandSink(command, config.port),
      risk: riskFlags(taskText(record), config.riskWords).map((f) => f.flag).filter((f) => config.executorRiskFlags.includes(f)),
    };
    let verdict: PolicyDecision;
    try { verdict = decide(req, ports); } catch (error) { verdict = { decision: 'deny', reasons: [`The policy check failed, so nothing ran: ${(error as Error).message}`] }; }
    let receipt: ExecutorReceipt;
    try {
      const ran = verdict.decision === 'allow-in-sandbox' && sandbox ? await execute(req, sandbox, config, this.deps.git(sessionId) ?? refusedGit) : { exitCode: null, stdout: '', stderr: '', filesChanged: [], filesChangedTotal: 0 };
      receipt = { actionId: req.actionId, sessionId, kind: req.kind, decision: verdict.decision, reasons: verdict.reasons, ...ran, startedAt, endedAt: new Date().toISOString() };
    } catch (error) {
      receipt = { actionId: req.actionId, sessionId, kind: req.kind, decision: verdict.decision, reasons: [...verdict.reasons, `The executor failed: ${(error as Error).message}`], exitCode: null, stdout: '', stderr: '', filesChanged: [], filesChangedTotal: 0, startedAt, endedAt: new Date().toISOString() };
    }
    for (const f of receipt.filesChanged) if (f.sha256) written.add(req.kind === 'command' ? sandbox ?? record.root : req.cwd, f.path);
    const kept = this.receipts.record(req, receipt);
    return { receipt: kept, summary: summarize(kept, config.executorResultChars, config.executorResultFiles) };
  }
}
