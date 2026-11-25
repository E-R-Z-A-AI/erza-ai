import { randomUUID } from 'node:crypto';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { mainExit } from '../engine/disabled.ts';
import { withMessage } from '../engine/chat-turns.ts';
import { NO_JSONATA, renderNode } from '../engine/templates.ts';
import { errorPayload, routeError } from '../engine/error-payload.ts';
import { follow, Graph, initialVars, write } from '../engine/graph.ts';
import { decide, isIdempotent, type NodeContext } from '../engine/steps.ts';
import { RUNNER_STEPS } from '../nodes/runner.ts';
import type { EngineEventBody, InterruptAnswer, RuntimeBindings } from '../engine/port.ts';
import type { RunRow } from '../engine/run-store.ts';
import type { RunnerConfig } from './config.ts';
import { onPath } from './bindings.ts';
import { missingEnv, type EnvSpec } from './env.ts';
import { shipped } from './shipped.ts';
import type { FileRunStore, RunRecord } from './store.ts';

export interface EnvSchema extends EnvSpec { runtimes: { stepId: string; runtime: string }[]; egressHosts: string[] }
export type Emit = (event: EngineEventBody) => void;
export interface HostDeps { def: WorkflowDefinition; schema: EnvSchema; store: FileRunStore; bindings: RuntimeBindings; config: RunnerConfig; env: NodeJS.ProcessEnv }
export interface Decision { kind: InterruptAnswer; value?: unknown }

const RUNNER_SCOPE = { kind: 'client', id: 'runner' };
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Host {
  private readonly graph: Graph;
  private readonly d: HostDeps;
  constructor(deps: HostDeps) { this.d = deps; this.graph = new Graph(deps.def); }

  // Why the run cannot start on this machine, or null.
  preflight(): string | null {
    const missing = missingEnv(this.d.schema, this.d.env);
    if (missing.length) return `These are not set: ${missing.join(', ')}. Put them in .env or the environment.`;
    for (const n of this.d.def.nodes) if (!shipped(n.type)) return `Step "${n.id}" is a "${n.type}" step, which this runner does not ship.`;
    for (const r of this.d.schema.runtimes) {
      const command = this.d.config.runtimeCommands[r.runtime] ?? r.runtime;
      if (!onPath(command, this.d.env)) return `Step "${r.stepId}" needs the runtime "${r.runtime}", but its command "${command}" was not found on PATH.`;
    }
    return null;
  }

  async start(input: unknown, emit: Emit, opts: { runId?: string; idempotencyKey?: string; meta?: Partial<RunRecord> } = {}): Promise<RunRecord> {
    const { store } = this.d;
    const held = opts.idempotencyKey ? store.byKey(opts.idempotencyKey) : null;
    if (held) { const run = store.get(held); if (run) return run; }
    const run: RunRecord = { id: opts.runId ?? randomUUID(), status: 'running', input, output: null, failure: null, vars: initialVars(this.d.def), interrupts: {}, steps: [], ...opts.meta };
    if (store.get(run.id)) throw new Error(`A run "${run.id}" already exists.`);
    if (opts.idempotencyKey) store.keep(opts.idempotencyKey, run.id);
    const problem = this.preflight();
    if (problem) { run.status = 'failed'; run.failure = problem; store.save(run); emit({ kind: 'run-failed', reason: problem }); return run; }
    store.save(run);
    emit({ kind: 'run-started' });
    return this.drive(run, emit);
  }

  async resume(runId: string, decision: Decision, emit: Emit): Promise<RunRecord> {
    const run = this.d.store.get(runId);
    if (!run) throw new Error(`There is no run "${runId}".`);
    const open = Object.values(run.interrupts).find((i) => i.state === 'open');
    if (run.status !== 'waiting' || !open) throw new Error(`Run "${runId}" is not waiting for a decision.`);
    if (!open.allowed.includes(decision.kind)) throw new Error(`This approval takes ${open.allowed.join(', ')}.`);
    const parked = run.vars.parked[open.id];
    const outcome = decide(this.graph.node(parked.node), { interruptId: open.id, kind: decision.kind, value: decision.value, by: 'client' });
    write(this.d.def, run.vars, outcome.writes ?? {});
    follow(this.graph, run.vars, parked.node, outcome.port!);
    delete run.vars.parked[open.id];
    open.state = 'answered';
    run.status = 'running';
    emit({ kind: 'node-finished', nodeId: parked.node, costUsd: null, ms: 0 });
    return this.drive(run, emit);
  }

  // The next message of a conversation, delivered to the reply step that waits for it.
  // human: the transport marked the message as a request for a person; a step without that exit takes it as text.
  async say(runId: string, message: string, emit: Emit, human = false): Promise<RunRecord> {
    const run = this.d.store.get(runId);
    if (!run) throw new Error(`There is no run "${runId}".`);
    const open = Object.values(run.interrupts).find((i) => i.state === 'open' && this.graph.node(i.nodeId).type === 'chat.reply_wait');
    if (run.status !== 'waiting' || !open) throw new Error(`Run "${runId}" is not waiting for a message.`);
    const c = this.graph.node(open.nodeId).config as { output: string; history: string };
    const held = run.vars.values[c.history];
    const list = withMessage(Array.isArray(held) ? held : [], { role: 'user', text: message, at: new Date().toISOString() }, Number.MAX_SAFE_INTEGER);
    const port = human && this.d.def.edges.some((e) => e.from === open.nodeId && e.fromPort === 'human') ? 'human' : 'next';
    return this.release(run, open.id, emit, port, { [c.output]: message, [c.history]: list });
  }

  // The type of the step a waiting run is parked at.
  waitingAt(run: RunRecord): string | null {
    const open = Object.values(run.interrupts).find((i) => i.state === 'open');
    return run.status === 'waiting' && open ? this.graph.node(open.nodeId).type : null;
  }

  // A handoff to staff ends by the exit named.
  async handoff(runId: string, port: 'back' | 'timeout' | 'unavailable', emit: Emit): Promise<RunRecord> {
    const run = this.d.store.get(runId);
    const open = run && Object.values(run.interrupts).find((i) => i.state === 'open' && this.graph.node(i.nodeId).type === 'chat.handoff');
    if (!run || run.status !== 'waiting' || !open) throw new Error(`Run "${runId}" is not handed to staff.`);
    return this.release(run, open.id, emit, port, {});
  }

  // A signed outside call delivered to the wait-for-event step that waits for it.
  async event(runId: string, nodeId: string, body: unknown, emit: Emit): Promise<RunRecord> {
    const run = this.d.store.get(runId);
    const open = run && Object.values(run.interrupts).find((i) => i.state === 'open' && i.nodeId === nodeId && i.waits?.kind === 'event');
    if (!run || run.status !== 'waiting' || !open) throw new Error(`Run "${runId}" is not waiting for an event at "${nodeId}".`);
    const c = this.graph.node(nodeId).config as { output: string };
    return this.release(run, open.id, emit, 'next', { [c.output]: body });
  }

  // A timer wait goes on when its time comes; any other wait whose time ran out leaves by its timeout exit.
  async expire(runId: string, emit: Emit, now = Date.now()): Promise<RunRecord | null> {
    const run = this.d.store.get(runId);
    const open = run && Object.values(run.interrupts).find((i) => i.state === 'open' && i.dueAt != null && i.dueAt <= now);
    return run && open ? this.release(run, open.id, emit, open.waits?.kind === 'timer' ? 'next' : 'timeout', {}) : null;
  }

  // Runs that are not conversations; the conversation sweep looks after those.
  async wake(now = Date.now()): Promise<number> {
    let woken = 0;
    for (const id of this.d.store.ids()) {
      const run = this.d.store.get(id);
      if (!run || run.sid || run.status !== 'waiting') continue;
      if (await this.expire(id, () => {}, now).catch(() => null)) woken += 1;
    }
    return woken;
  }

  private release(run: RunRecord, interruptId: string, emit: Emit, port: string, writes: Record<string, unknown>): Promise<RunRecord> {
    const parked = run.vars.parked[interruptId];
    write(this.d.def, run.vars, writes);
    follow(this.graph, run.vars, parked.node, port);
    delete run.vars.parked[interruptId];
    run.interrupts[interruptId]!.state = 'answered';
    run.status = 'running';
    emit({ kind: 'node-finished', nodeId: parked.node, costUsd: null, ms: 0 });
    return this.drive(run, emit);
  }

  private async drive(run: RunRecord, emit: Emit): Promise<RunRecord> {
    const { store, def } = this.d;
    const fail = (reason: string) => { run.status = 'failed'; run.failure = reason; store.save(run); emit({ kind: 'run-failed', reason }); return run; };
    for (;;) {
      const vars = run.vars;
      if (!vars.frontier.length) {
        if (Object.keys(vars.parked).length) { run.status = 'waiting'; store.save(run); return run; }
        run.status = 'finished'; run.output = vars.values; store.save(run);
        emit({ kind: 'run-finished', output: run.output });
        return run;
      }
      const arrival = vars.frontier.shift()!;
      const node = this.graph.node(arrival.node);
      if (++vars.visits > this.d.config.stepLimit) return fail(`The run took more than ${this.d.config.stepLimit} steps; it was stopped as runaway.`);
      if (node.disabled) {
        const exit = mainExit(node);
        if (exit) follow(this.graph, vars, node.id, exit);
        store.save(run);
        continue;
      }
      const exec = RUNNER_STEPS[node.type];
      emit({ kind: 'node-started', nodeId: node.id });
      const started = Date.now();
      const attempts = 1 + (node.retry && (!node.retry.onlyIdempotent || isIdempotent(exec, node)) ? node.retry.max : 0);
      let outcome: Awaited<ReturnType<typeof exec.run>> | null = null;
      let work = structuredClone(vars);
      let error = '';
      for (let n = 1; n <= attempts && !outcome; n++) {
        work = structuredClone(vars);
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), node.timeoutMs ?? this.d.config.stepTimeoutMs);
        try {
          const ctx: NodeContext = {
            run: { id: run.id, input: run.input, scope: RUNNER_SCOPE, projectId: null } as unknown as RunRow, node: renderNode(node, (x) => this.evaluate(run, work, x)), port: arrival.port, vars: work, graph: this.graph, bindings: this.d.bindings, attempt: n, signal: ctl.signal,
            request: { runId: run.id, nodeId: node.id, attempt: n, signal: ctl.signal, emit: (e: EngineEventBody) => { if (e.kind === 'route') (run.routes ??= []).push({ nodeId: e.nodeId, visit: e.visit, case: e.case, reason: e.reason }); emit(e); } } as NodeContext['request'],
            onHandle: () => {}, evaluate: (x) => this.evaluate(run, work, x),
          };
          const stopped = new Promise<never>((_, no) => ctl.signal.addEventListener('abort', () => no(new Error('The step took too long.'))));
          outcome = await Promise.race([Promise.resolve(exec.run(ctx)), stopped]);
        } catch (e) {
          error = text(e);
          run.steps.push({ nodeId: node.id, attempt: n, state: 'failed', ms: Date.now() - started, error });
          emit({ kind: 'node-failed', nodeId: node.id, reason: error });
          const wait = node.retry?.backoffMs ?? 0;
          if (n < attempts && wait) await new Promise((r) => setTimeout(r, wait));
        } finally { clearTimeout(timer); }
      }
      if (!outcome) {
        const route = node.onError === 'continue' ? 'next' : typeof node.onError === 'object' ? node.onError.route : null;
        if (!route) return fail(`${node.id}: ${error}`);
        routeError(def, vars, node, errorPayload(node, error, attempts, this.d.config.errorChars, new Date()));
        follow(this.graph, vars, node.id, route);
        store.save(run);
        continue;
      }
      write(def, work, outcome.writes ?? {});
      const ms = Date.now() - started;
      if (outcome.park) {
        const { interruptId, interrupt } = outcome.park;
        work.parked[interruptId] = { node: node.id, visit: vars.visits };
        run.interrupts[interruptId] = { ...interrupt, nodeId: node.id, state: 'open', dueAt: outcome.park.dueAt };
        emit({ kind: 'interrupt', nodeId: node.id, interrupt });
      } else if (outcome.port) follow(this.graph, work, node.id, outcome.port, outcome.edges);
      Object.assign(run.vars, work);
      run.steps.push({ nodeId: node.id, attempt: 1, state: outcome.park ? 'waiting' : 'done', ms, error: null });
      if (!outcome.park) emit({ kind: 'node-finished', nodeId: node.id, costUsd: outcome.costUsd ?? null, ms });
      store.save(run);
    }
  }

  private evaluate(run: RunRecord, work: { values: Record<string, unknown> }, x: { lang: string; src: string }): unknown {
    if (x.lang === 'jsonata') throw new Error(NO_JSONATA);
    const compiled = this.d.bindings.lang.compile(x.src);
    if (!compiled.ok) throw new Error(`The expression does not read: ${compiled.error}`);
    return compiled.compiled.evaluate({ state: work.values, inputs: run.input }, this.d.config.expressionSteps);
  }
}

export function toDecision(raw: unknown): Decision {
  if (raw === 'approve' || raw === 'reject') return { kind: raw };
  if (raw && typeof raw === 'object' && 'kind' in raw) return raw as Decision;
  if (typeof raw === 'string' && raw) return { kind: 'answer', value: raw };
  throw new Error('A decision is "approve", "reject", or text for an answer.');
}
