import type { RunTraceNode, TraceStep, TraceTotals } from '../../../../../contracts/workflows.ts';
import type { RunStore } from './run-store.ts';

export interface SessionUse { costUsd: number | null; tokens: { input: number; output: number } | null }
export interface TraceDeps { runs: Pick<RunStore, 'traceSteps' | 'stepTotals' | 'childRuns' | 'get' | 'exits'>; depth: number; children: number; stepsPage: number; session: (id: string) => SessionUse | null }

const sum = (xs: (number | null)[]): number | null => { const known = xs.filter((x): x is number => x !== null); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
const addTokens = (xs: ({ input: number; output: number } | null)[]): TraceTotals['tokens'] => {
  const known = xs.filter((x): x is { input: number; output: number } => x !== null);
  return known.length ? { input: known.reduce((a, t) => a + t.input, 0), output: known.reduce((a, t) => a + t.output, 0) } : null;
};

const toStep = (d: TraceDeps, exits: Map<string, string>) => (s: Awaited<ReturnType<TraceDeps['runs']['traceSteps']>>[number]): TraceStep => {
  const used = s.sessionId ? d.session(s.sessionId) : null;
  const exit = exits.get(`${s.nodeId}:${s.visit}`);
  return { nodeId: s.nodeId, visit: s.visit, attempt: s.attempt, state: s.state, startedAt: s.startedAt, ms: s.ms, costUsd: s.costUsd ?? used?.costUsd ?? null, tokens: s.tokens ?? used?.tokens ?? null, error: s.error, sessionId: s.sessionId, ...(s.personaId ? { personaId: s.personaId } : {}), ...(s.received ? { received: s.received } : {}), ...(s.resumed !== undefined ? { resumed: s.resumed } : {}), ...(exit ? { exit } : {}) };
};

export async function traceStepPage(d: TraceDeps, runId: string, after?: { visit: number; attempt: number }): Promise<{ steps: TraceStep[]; more: boolean }> {
  const rows = await d.runs.traceSteps(runId, { limit: d.stepsPage + 1, ...(after ? { after } : {}) });
  return { steps: rows.slice(0, d.stepsPage).map(toStep(d, await d.runs.exits(runId))), more: rows.length > d.stepsPage };
}

async function ownTotals(d: TraceDeps, runId: string): Promise<TraceTotals> {
  const t = await d.runs.stepTotals(runId);
  const costs: (number | null)[] = [t.costUsd];
  const tokens: ({ input: number; output: number } | null)[] = [t.tokens];
  for (const s of t.sessions) {
    const used = d.session(s.sessionId);
    if (!s.hasCost) costs.push(used?.costUsd ?? null);
    if (!s.hasTokens) tokens.push(used?.tokens ?? null);
  }
  return { ms: t.ms, costUsd: sum(costs), tokens: addTokens(tokens) };
}

export async function runTrace(d: TraceDeps, runId: string, level = 1, parentNodeId: string | null = null): Promise<RunTraceNode> {
  const run = await d.runs.get(runId);
  const { steps, more } = await traceStepPage(d, runId);
  const rows = level < d.depth ? await d.runs.childRuns(runId, d.children + 1) : [];
  const children = await Promise.all(rows.slice(0, d.children).map((c) => runTrace(d, c.id, level + 1, c.parentNodeId)));
  const own = await ownTotals(d, runId);
  const totals: TraceTotals = {
    ms: own.ms + children.reduce((a, c) => a + c.totals.ms, 0),
    costUsd: sum([own.costUsd, ...children.map((c) => c.totals.costUsd)]),
    tokens: addTokens([own.tokens, ...children.map((c) => c.totals.tokens)]),
  };
  return { runId, parentNodeId, workflowId: run?.workflowId ?? '', status: run?.status ?? 'unknown', startedAt: run?.startedAt ?? '', finishedAt: run?.finishedAt ?? null, steps, stepsMore: more, children, totals, cut: rows.length > d.children };
}
