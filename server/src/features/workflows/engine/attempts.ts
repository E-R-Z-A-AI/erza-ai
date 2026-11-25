import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { AgentResume, RuntimeBindings, RuntimeStepHandle } from './port.ts';
import type { Commit, RunRow, RunStore } from './run-store.ts';
import type { Graph, Vars } from './graph.ts';
import { movedPin } from './pinned-ids.ts';
import { renderNodeAsync } from './templates.ts';
import { coalescing, type TokenFlush } from './token-buffer.ts';
import { enforceDoneWhen } from './done-when-gate.ts';
import { checkExpects } from './expects.ts';
import { askToPermit, costOf, isIdempotent, type NodeContext, type Outcome, type StepExecutor } from './steps.ts';

class Refused extends Error {}
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function within<T>(ms: number, ctl: AbortController, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const own = new AbortController();
  let timedOut = false;
  const link = () => own.abort();
  ctl.signal.addEventListener('abort', link);
  const timer = setTimeout(() => { timedOut = true; own.abort(); }, ms);
  const stopped = new Promise<never>((_, reject) => own.signal.addEventListener('abort', () => reject(new Error(timedOut ? `Took longer than ${ms} ms. Raise this step's timeout, or ACC_WORKFLOW_STEP_TIMEOUT_MS for every step.` : 'Cancelled.'))));
  try { return await Promise.race([work(own.signal), stopped]); } finally { clearTimeout(timer); ctl.signal.removeEventListener('abort', link); }
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const wake = () => { clearTimeout(timer); signal.removeEventListener('abort', wake); resolve(); };
  const timer = setTimeout(wake, ms);
  signal.addEventListener('abort', wake, { once: true });
});

export interface AttemptArgs {
  runs: RunStore;
  run: RunRow;
  node: WorkflowNode;
  exec: StepExecutor;
  port: string;
  visit: number;
  resume?: AgentResume;
  held?: unknown;
  vars: Vars;
  graph: Graph;
  bindings: RuntimeBindings;
  ctl: AbortController;
  stepTimeoutMs: number;
  approvalWaitMs?: number;
  firstAttempt?: number;
  projectPath?: (projectId: string) => string | null;
  expectsScan?: number;
  templateChars?: number;
  keepOutputChars?: number;
  tokenFlush?: TokenFlush;
  evaluator: (vars: Vars) => NodeContext['evaluate'];
}
export interface Attempted { outcome: Outcome | null; work: Vars; error: string; used: number; handle?: RuntimeStepHandle; stopped: boolean }

// The attempts of one node with its retry, timeout and policy gate, each written to the run's step rows. Both adapters run a node through it.
export async function attempt(a: AttemptArgs): Promise<Attempted> {
  const { runs, run, node, exec, visit, ctl } = a;
  const attempts = 1 + (node.retry && (!node.retry.onlyIdempotent || isIdempotent(exec, node)) ? node.retry.max : 0);
  const personaId = (node.config as { personaId?: string } | undefined)?.personaId;
  const profileId = (node.config as { profileId?: string } | undefined)?.profileId;
  let outcome: Outcome | null = null;
  let work = structuredClone(a.vars);
  let error = '';
  let used = 1;
  let handle: RuntimeStepHandle | undefined;
  const first = a.firstAttempt ?? 1;
  for (let n = first; n < first + attempts && !outcome; n++) {
    if (ctl.signal.aborted) return { outcome, work, error, used, handle, stopped: true };
    used = n;
    if (!(await runs.commit(run.id, { steps: [{ visit, attempt: n, nodeId: node.id, state: 'running' }], events: n === 1 ? [{ kind: 'node-started', nodeId: node.id }] : [] }))) return { outcome, work, error, used, handle, stopped: true };
    work = structuredClone(a.vars);
    const began = Date.now();
    let ran: Outcome | null = null;
    let pending = Promise.resolve();
    const later = (c: Commit) => { pending = pending.then(() => runs.commit(run.id, c).then(() => {})); };
    const tokens = coalescing((event) => later({ events: [event] }), a.tokenFlush);
    try {
      let permit: string | null = null;
      if (exec.step) {
        const gating = { kind: exec.step, runId: run.id, nodeId: node.id, scope: run.scope, projectId: run.projectId, ...(personaId ? { personaId } : {}), ...(profileId ? { profileId } : {}) };
        const refusal = await a.bindings.gate(gating);
        if (refusal) throw new Refused(refusal);
        if (a.port !== 'approved' && a.port !== 'permitted') permit = (await a.bindings.threeWay?.(gating)) ?? null;
      }
      const since = Date.now();
      outcome = permit ? { port: null, park: askToPermit(permit) } : await within(node.timeoutMs ?? a.stepTimeoutMs + (exec.step === 'runtime' ? a.approvalWaitMs ?? 0 : 0), ctl, async (signal) => {
        const rendered = await renderNodeAsync(node, a.evaluator(work), a.bindings.lang.transform, { state: work.values, inputs: run.input }, a.templateChars, signal);
        const moved = movedPin(node, rendered);
        if (moved) throw new Refused(`The step "${node.id}" resolved ${moved.slice(1)} to something other than what was approved when this version was published, so it was not started.`);
        const ctx: NodeContext = {
          run, node: rendered, port: a.port, vars: work, graph: a.graph, bindings: a.bindings, attempt: n, signal, evaluate: a.evaluator(work), ...(a.resume ? { resume: a.resume } : {}), ...(a.held === undefined ? {} : { held: a.held }),
          request: { runId: run.id, nodeId: node.id, attempt: n, scope: run.scope, runAs: run.runAs, projectId: run.projectId, attended: run.attended, ...(run.parentRunId ? { parentRunId: run.parentRunId } : {}), ...(run.item ? { item: run.item } : {}), ...(a.approvalWaitMs ? { approvalWaitMs: a.approvalWaitMs } : {}), signal, emit: tokens.emit },
          onHandle: (h) => { handle = h; later({ steps: [{ visit, attempt: n, nodeId: node.id, state: 'running', handle: h }] }); },
        };
        return exec.run(ctx);
      });
      ran = outcome;
      if (outcome.park && !permit && !outcome.park.interrupt.waits) {
        const why = await a.bindings.parkRefusal?.({ runId: run.id, nodeId: node.id });
        if (why) throw new Refused(why);
      }
      if (!outcome.park) await a.bindings.taint?.({ runId: run.id, nodeId: node.id });
      tokens.end();
      await pending;
      if (node.expects && !outcome.park) {
        const checks = checkExpects(node.expects, { root: run.projectId ? a.projectPath?.(run.projectId) ?? null : null, since, values: { ...work.values, ...outcome.writes }, scan: a.expectsScan ?? 2000 });
        await runs.commit(run.id, { events: [{ kind: 'expects', nodeId: node.id, checks: checks.map(({ what, ok }) => ({ what, ok })) }] });
        const missed = checks.filter((x) => !x.ok);
        if (missed.length) { outcome = null; throw new Error(missed.map((x) => x.why).join(' ')); }
      }
      if (node.doneWhen && !outcome.park) {
        const done = outcome;
        outcome = null;
        outcome = await enforceDoneWhen({ keepChars: a.keepOutputChars ?? 0, runs, runId: run.id, node, outcome: done, bindings: a.bindings, request: { runId: run.id, nodeId: node.id, attempt: n, scope: run.scope, runAs: run.runAs, projectId: run.projectId, attended: run.attended, ...(run.item ? { item: run.item } : {}), signal: ctl.signal, emit: () => {} } });
      }
    } catch (e) {
      tokens.end();
      await pending.catch(() => {});
      if (ctl.signal.aborted) return { outcome, work, error, used, handle, stopped: true };
      error = message(e);
      if (!(await runs.commit(run.id, { steps: [{ visit, attempt: n, nodeId: node.id, state: 'failed', error, ms: Date.now() - began, costUsd: ran ? costOf(ran) : 0 }], events: [{ kind: 'node-failed', nodeId: node.id, reason: error }] }))) return { outcome, work, error, used, handle, stopped: true };
      if (e instanceof Refused) break;
      const backoff = node.retry?.backoffMs ?? 0;
      if (n < first + attempts - 1 && backoff) await pause(Math.min(backoff, a.stepTimeoutMs), ctl.signal);
    }
  }
  return { outcome, work, error, used, handle, stopped: false };
}
