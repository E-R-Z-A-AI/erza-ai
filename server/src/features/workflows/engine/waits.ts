import { randomUUID } from 'node:crypto';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { RunStatus, Waits } from './port.ts';
import { cfg, next, type Outcome } from './steps.ts';

export const DURATION_UNITS_MS = { seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
export const ENDED: readonly RunStatus[] = ['finished', 'failed', 'cancelled'];

export function parkFor(question: string, waits: Waits, dueAt: number | null): NonNullable<Outcome['park']> {
  const id = randomUUID();
  return { interruptId: id, interrupt: { id, question, allowed: [], timeoutMs: null, timeoutDecision: null, waits }, dueAt };
}

export interface WaitFacts { dueAt: number | null; now: number; child: { status: RunStatus; output: unknown; failure: string | null } | null }
// Whether a system wait has ended, and where that sends the run; null while it goes on.
export function wakes(node: WorkflowNode, waits: Extract<Waits, { kind: 'timer' | 'run' }>, f: WaitFacts): { outcome: Outcome } | { error: string } | null {
  if (waits.kind === 'timer') return f.dueAt !== null && f.dueAt <= f.now ? { outcome: next } : null;
  if (!f.child || !ENDED.includes(f.child.status)) return null;
  if (f.child.status !== 'finished') return { error: `The workflow run ${waits.runId} ${f.child.status}${f.child.failure ? `: ${f.child.failure}` : '.'}` };
  return { outcome: { ...next, writes: { [cfg<{ output: string }>(node).output]: f.child.output } } };
}
