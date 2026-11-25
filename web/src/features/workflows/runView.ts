import type { StateLook } from '../../shared/status.ts';
import { AlertTriangle, CheckCircle2, CircleHelp, Hand, Loader2, type LucideIcon } from 'lucide-react';

export interface EngineEvent { seq: number; at: string; kind: string; nodeId?: string; ms?: number; costUsd?: number | null; reason?: string; case?: string; guardId?: string; on?: string; outcome?: string; output?: unknown; interrupt?: { id: string; question: string }; unsure?: string; checks?: ExpectResult[]; doneWhen?: string; result?: string }
export interface DoneWhenResult { line: string; result: string; reason: string; output?: string }
export interface ExpectResult { what: string; ok: boolean }
export interface GuardResult { id: string; on: string; outcome: string; reason: string }
export interface NodeRun { state: 'running' | 'done' | 'failed' | 'waiting'; ms: number | null; costUsd: number | null; reason: string | null; interruptId: string | null; route: { case: string; reason: string } | null; guards: GuardResult[]; unsure: string | null; expects: ExpectResult[]; doneWhen: DoneWhenResult | null }
export interface RunSummary { id: string; workflowId: string; versionId: string; status: string; failure: string | null; startedAt: string; finishedAt: string | null }
export interface RunDetail extends RunSummary { input: unknown; output: unknown; values: Record<string, unknown> }

export const RUN_DONE = ['finished', 'failed', 'cancelled'];

export function fold(events: EngineEvent[]): Record<string, NodeRun> {
  const out: Record<string, NodeRun> = {};
  for (const e of events) {
    if (!e.nodeId) continue;
    const was = out[e.nodeId] ?? { state: 'running', ms: null, costUsd: null, reason: null, interruptId: null, route: null, guards: [], unsure: null, expects: [], doneWhen: null };
    if (e.kind === 'node-started') out[e.nodeId] = { ...was, state: 'running', reason: null, route: null, guards: [], unsure: null, expects: [], doneWhen: null };
    else if (e.kind === 'done-when') out[e.nodeId] = { ...was, doneWhen: { line: e.doneWhen ?? '', result: e.result ?? 'unchecked', reason: e.reason ?? '', ...(typeof e.output === 'string' && e.output ? { output: e.output } : {}) } };
    else if (e.kind === 'expects') out[e.nodeId] = { ...was, expects: e.checks ?? [] };
    else if (e.kind === 'route') out[e.nodeId] = { ...was, route: { case: e.case ?? 'default', reason: e.reason ?? '' } };
    else if (e.kind === 'guard') out[e.nodeId] = { ...was, guards: [...was.guards, { id: e.guardId ?? e.nodeId, on: e.on ?? 'check', outcome: e.outcome ?? 'passed', reason: e.reason ?? '' }] };
    else if (e.kind === 'node-finished') out[e.nodeId] = { ...was, state: 'done', ms: e.ms ?? null, costUsd: e.costUsd ?? null, interruptId: null, unsure: e.unsure ?? null };
    else if (e.kind === 'node-failed') out[e.nodeId] = { ...was, state: 'failed', reason: e.reason ?? 'It failed.' };
    else if (e.kind === 'interrupt') out[e.nodeId] = { ...was, state: 'waiting', interruptId: e.interrupt?.id ?? null };
  }
  return out;
}

export const NODE_RUN_LOOK: Record<NodeRun['state'], { label: string; tone: StateLook['tone']; icon: LucideIcon; spin?: boolean }> = {
  running: { label: 'Running', tone: 'live', icon: Loader2, spin: true },
  waiting: { label: 'Waiting for you', tone: 'warn', icon: Hand },
  done: { label: 'Done', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: AlertTriangle },
};

const UNSURE_LOOK: (typeof NODE_RUN_LOOK)['done'] = { label: 'Unsure', tone: 'warn', icon: CircleHelp };
export const runLook: (run: NodeRun) => (typeof NODE_RUN_LOOK)['done'] & { spin?: boolean } = (run: NodeRun) => (run.state === 'done' && run.unsure !== null ? UNSURE_LOOK : NODE_RUN_LOOK[run.state]);

export const seconds = (ms: number | null): string => (ms === null ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
export const dollars = (usd: number | null): string => (usd === null ? 'no cost reported' : usd === 0 ? '$0' : usd < 0.0001 ? '<$0.0001' : `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`);

const DONE_WHEN_WORD: Record<string, string> = { met: 'met', unmet: 'not met', unchecked: 'could not be checked' };
export const doneWhenLine = (d: DoneWhenResult): string => `Done when: ${d.line} (${DONE_WHEN_WORD[d.result] ?? d.result}${d.reason ? `: ${d.reason}` : ''})`;

// The failure repeats the done-when line's reason when that is what failed; one of them is shown.
export const failureShown = (r: NodeRun): string | null => (r.reason && !(r.doneWhen && r.doneWhen.result !== 'met' && r.doneWhen.reason && r.reason.includes(r.doneWhen.reason)) ? r.reason : null);

export const GUARD_WORD: Record<string, string> = { passed: 'passed', sanitized: 'passed, with text masked', failed: 'failed', retried: 'failed, asked to answer again' };
export const guardLine = (g: GuardResult): string => `${g.on === 'check' ? 'Guard' : g.on === 'input' ? 'Input guard' : 'Output guard'} ${GUARD_WORD[g.outcome] ?? g.outcome}${g.reason ? `: ${g.reason}` : ''}`;
