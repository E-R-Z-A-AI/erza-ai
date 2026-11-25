import { Hono, type Context } from 'hono';
import { HttpError } from '../../shared/http.ts';
import { readOrRefuse } from '../../shared/read-capped.ts';
import { PERSONAL_SCOPE, type Scope } from '../access/index.ts';
import { TERMINAL } from './engine/port.ts';
import type { RunStore } from './engine/run-store.ts';
import type { RunService } from './engine/service.ts';
import type { WorkflowStore } from './store.ts';
import { replayGuard, sameSignature as same, signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from './webhook-sign.ts';

export interface ResumeHookDeps {
  workflows: Pick<WorkflowStore, 'version'>;
  runs: Pick<RunStore, 'get' | 'interruptsOf'>;
  service: Pick<RunService, 'resumeEvent'>;
  secret: (name: string, scope: Scope) => Promise<string | null>;
  windowMs: number;
  bodyBytes: number;
  bodyTimeoutMs: number;
  now?: () => number;
  audit?: (detail: string, outcome: 'accepted' | 'refused') => void;
}

export const NO_SUCH_WAIT = 'No such wait.';

export { replayGuard };

export type Refuse = (message: string, status: number, code?: string) => never;
export const refuser = (d: Pick<ResumeHookDeps, 'audit'>, label: string): Refuse => (message, status, code) => { d.audit?.(`${label}: ${message}`, 'refused'); throw new HttpError(message, status, code); };

export async function readSignedBody(c: Context, d: Pick<ResumeHookDeps, 'bodyBytes' | 'bodyTimeoutMs'>, refuse: Refuse): Promise<string> {
  if (Number(c.req.header('content-length') ?? 0) > d.bodyBytes) refuse('The body is too large.', 413);
  return readOrRefuse(c.req.raw.body, d.bodyBytes, d.bodyTimeoutMs, refuse);
}

// The call is signed like a webhook with the named secret; returns the delivery id.
export async function checkSignature(c: Context, d: Pick<ResumeHookDeps, 'secret' | 'windowMs' | 'now'>, secretName: string, raw: string, refuse: Refuse): Promise<string> {
  const timestamp = c.req.header(WEBHOOK_TIMESTAMP) ?? '';
  const delivery = c.req.header(WEBHOOK_DELIVERY) ?? '';
  const given = c.req.header(WEBHOOK_SIGNATURE) ?? '';
  if (!/^\d{1,13}$/.test(timestamp) || !/^[\w.:-]{1,128}$/.test(delivery) || !given) return refuse('The call needs the headers x-erza-timestamp, x-erza-delivery and x-erza-signature.', 400);
  const secret = await d.secret(secretName, PERSONAL_SCOPE);
  if (!secret || !same(given, signWebhook(secret, timestamp, delivery, raw))) return refuse('The signature does not match.', 401);
  if (Math.abs((d.now ?? Date.now)() - Number(timestamp) * 1000) > d.windowMs) return refuse('The call is outside the replay window.', 401, 'webhook-replay');
  return delivery;
}

// A run waiting for an event is resumed by a call signed like a webhook with the secret its wait step names.
export function resumeRoutes(d: ResumeHookDeps): Hono {
  const app = new Hono();
  const fresh = replayGuard(d.windowMs, d.now);

  app.post('/hooks/workflows/runs/:rid/resume/:nid', async (c) => {
    const rid = c.req.param('rid');
    const nid = c.req.param('nid');
    const refuse = refuser(d, `${rid}/${nid}`);
    const raw = await readSignedBody(c, d, refuse);

    const run = await d.runs.get(rid);
    if (!run || TERMINAL.includes(run.status)) return refuse(NO_SUCH_WAIT, 404);
    const open = (await d.runs.interruptsOf(rid, 'open')).find((i) => i.nodeId === nid && i.interrupt.waits?.kind === 'event');
    const node = (await d.workflows.version(run.workflowId, run.versionId)).definition.nodes.find((n) => n.id === nid);
    const secretName = (node?.config as { secret?: string } | undefined)?.secret;
    if (!open || !secretName || node?.type === 'chat.reply_wait') return refuse(NO_SUCH_WAIT, 404);

    const delivery = await checkSignature(c, d, secretName, raw, refuse);
    if (!fresh(c.req.header(WEBHOOK_SIGNATURE) ?? '')) return refuse('This delivery was already taken.', 409, 'webhook-replay');
    let body: unknown = null;
    if (raw) { try { body = JSON.parse(raw); } catch { return refuse('The body is not valid JSON.', 400); } }
    if (!(await d.service.resumeEvent(rid, open.id, body, `webhook:${delivery}`))) return refuse('The wait was already resumed.', 409, 'already-resumed');
    d.audit?.(`${rid}/${nid}: delivery ${delivery}`, 'accepted');
    return c.json({ runId: rid }, 202);
  });

  return app;
}
