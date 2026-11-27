import { Hono, type Context } from 'hono';
import type { ApprovalCard } from '../../../../../contracts/inbox.ts';
import type { RunTraceResponse, RunTraceStepsResponse, RunTrigger, WorkflowRunsResponse } from '../../../../../contracts/workflows.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import { LocalIdentity, PERSONAL_SCOPE } from '../../access/index.ts';
import type { InterruptAnswer } from './port.ts';
import type { RunService } from './service.ts';

const ANSWERS: readonly InterruptAnswer[] = ['approve', 'reject', 'edit', 'answer'];
const text = (v: unknown, field: string, max: number): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(`${field}: text of 1 to ${max} characters.`);
  return v.trim();
};

export interface RunRouteDeps {
  service: RunService; audit: Audit; listLimit: number; textChars: number;
  versionNumbers: (workflowId: string) => Promise<Map<string, number>>;
  runsPage: number; runsPageMax: number;
  approvals: (page?: { limit?: number; after?: { createdAt: string; id: string } }) => Promise<ApprovalCard[]>;
  approvalsPage: number;
  trace: (runId: string) => Promise<RunTraceResponse['trace']>;
  sessionCost: (sessionId: string) => number | null;
  traceSteps: (runId: string, after?: { visit: number; attempt: number }) => Promise<RunTraceStepsResponse>;
}

const costOf = (r: { costUsd: number | null; unpricedSessions: string[] }, sessionCost: (id: string) => number | null): number | null => {
  const known = [r.costUsd, ...r.unpricedSessions.map(sessionCost)].filter((x): x is number => x !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

const triggerOf = (kind: string, parent: string | null): RunTrigger => (parent ? 'sub-workflow' : kind === 'manual' || kind === 'webhook' || kind === 'schedule' || kind === 'form' ? kind : 'event');

export function runRoutes({ service, audit, listLimit, textChars, versionNumbers, runsPage, runsPageMax, approvals, approvalsPage, trace, sessionCost, traceSteps }: RunRouteDeps): Hono {
  const app = new Hono();
  const actor = (c: Context) => {
    const a = new LocalIdentity().resolve(c);
    if (!a) throw new HttpError('Not signed in.', 401);
    return a;
  };

  app.post('/api/workflows/:wid/runs', async (c) => {
    const b = await readBody(c);
    const optional = (key: 'runAs' | 'projectId' | 'idempotencyKey' | 'stopAfter') => { const v = text(b[key], key, textChars); return v ? { [key]: v } : {}; };
    const cardId = text(b.cardId, 'cardId', textChars);
    const runId = await service.start({ workflowId: c.req.param('wid'), input: b.input, scope: PERSONAL_SCOPE, actor: actor(c), ...optional('runAs'), ...optional('projectId'), ...optional('idempotencyKey'), ...optional('stopAfter'), ...(cardId ? { item: { index: 0, label: null, parallel: false, cardId } } : {}) });
    const projectId = text(b.projectId, 'projectId', textChars);
    audit({ actor: 'person', area: 'workflows', action: cardId ? 'run started on a card' : 'run started', ...(projectId ? { projectId } : {}), detail: `workflow ${c.req.param('wid')}, run ${runId}${cardId ? `, card ${cardId}` : ''}`, outcome: 'started' });
    return c.json({ runId }, 201);
  });

  app.get('/api/workflows/:wid/runs', async (c) => {
    const raw = c.req.query('limit');
    const limit = raw === undefined ? runsPage : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > runsPageMax) throw new HttpError(`limit: a whole number from 1 to ${runsPageMax}.`);
    let after: { startedAt: string; id: string } | null = null;
    const cursor = c.req.query('cursor');
    if (cursor) {
      try { const [startedAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as string[]; if (typeof startedAt !== 'string' || typeof id !== 'string') throw new Error(); after = { startedAt, id }; } catch { throw new HttpError('cursor: use the nextCursor of the page before.'); }
    }
    const numbers = await versionNumbers(c.req.param('wid'));
    const { rows, more } = await service.listOf(c.req.param('wid'), PERSONAL_SCOPE, limit, after);
    const last = rows.at(-1);
    return c.json({
      runs: rows.map((r) => ({ id: r.id, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, costUsd: costOf(r, sessionCost), failure: r.failure, versionId: r.versionId, versionNumber: numbers.get(r.versionId) ?? null, trigger: triggerOf(r.triggerKind, r.parentRunId) })),
      nextCursor: more && last ? Buffer.from(JSON.stringify([last.startedAt, last.id])).toString('base64url') : null,
    } satisfies WorkflowRunsResponse);
  });

  app.get('/api/workflow-runs', async (c) => c.json({ runs: (await service.list(PERSONAL_SCOPE, listLimit)).map(({ vars: _v, input: _i, ...run }) => run) }));
  app.get('/api/workflow-runs/:rid', async (c) => c.json({ run: await service.state(c.req.param('rid'), PERSONAL_SCOPE) }));

  // Last-Event-ID is what a reconnecting stream client sends; fromSeq is the same thing as a query.
  app.get('/api/workflow-runs/:rid/events', async (c) => {
    const raw = c.req.query('fromSeq') ?? c.req.header('last-event-id') ?? '0';
    const from = Number(raw);
    if (!Number.isInteger(from) || from < 0) throw new HttpError('fromSeq: the last event number you have, 0 for all.');
    return c.json({ events: await service.events(c.req.param('rid'), PERSONAL_SCOPE, from) });
  });

  app.get('/api/workflow-runs/:rid/trace', async (c) => {
    await service.state(c.req.param('rid'), PERSONAL_SCOPE);
    return c.json({ trace: await trace(c.req.param('rid')) } satisfies RunTraceResponse);
  });

  app.get('/api/workflow-runs/:rid/trace/steps', async (c) => {
    await service.state(c.req.param('rid'), PERSONAL_SCOPE);
    const m = /^(\d+)\.(\d+)$/.exec(c.req.query('after') ?? '0.0');
    if (!m) throw new HttpError('after: the visit and attempt of the last step you have, as 12.1.');
    return c.json(await traceSteps(c.req.param('rid'), { visit: Number(m[1]), attempt: Number(m[2]) }) satisfies RunTraceStepsResponse);
  });

  app.get('/api/workflow-runs/:rid/approvals', async (c) => c.json({ approvals: (await approvals()).filter((a) => a.runId === c.req.param('rid')) }));

  // Oldest first, a page at a time: after is the since and interruptId of the last card you have, joined by a bar.
  app.get('/api/workflow-approvals', async (c) => {
    const raw = c.req.query('after');
    const at = raw ? raw.lastIndexOf('|') : -1;
    if (raw && at < 1) throw new HttpError('after: the since and interruptId of the last approval you have, joined by a bar.');
    const cards = await approvals({ limit: approvalsPage + 1, ...(raw ? { after: { createdAt: raw.slice(0, at), id: raw.slice(at + 1) } } : {}) });
    const page = cards.slice(0, approvalsPage);
    const last = page.at(-1);
    return c.json({ approvals: page, next: cards.length > approvalsPage && last ? `${last.since}|${last.interruptId}` : null });
  });

  app.post('/api/workflow-runs/:rid/interrupts/:iid', async (c) => {
    const b = await readBody(c);
    if (typeof b.decision !== 'string' || !ANSWERS.includes(b.decision as InterruptAnswer)) throw new HttpError(`decision: one of ${ANSWERS.join(', ')}.`);
    await service.answer(c.req.param('rid'), PERSONAL_SCOPE, c.req.param('iid'), b.decision as InterruptAnswer, b.value, actor(c));
    const remembered = b.decision === 'approve' && (b.value as { remember?: boolean } | undefined)?.remember === true;
    audit({ actor: 'person', area: 'workflows', action: remembered ? 'step approved and remembered' : 'step answered', detail: `run ${c.req.param('rid')}, step ${c.req.param('iid')}: ${b.decision}`, outcome: String(b.decision) });
    return c.json({ answered: true });
  });

  app.post('/api/workflow-runs/:rid/cancel', async (c) => {
    const b = await readBody(c);
    await service.cancel(c.req.param('rid'), PERSONAL_SCOPE, text(b.reason, 'reason', textChars) ?? 'Cancelled by the person.');
    audit({ actor: 'person', area: 'workflows', action: 'run cancelled', detail: `run ${c.req.param('rid')}`, outcome: 'cancelled' });
    return c.json({ cancelled: true });
  });

  return app;
}
