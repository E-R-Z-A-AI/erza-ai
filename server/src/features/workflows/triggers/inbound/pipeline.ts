import { Hono, type Context } from 'hono';
import { HttpError } from '../../../../shared/http.ts';
import type { SourceOf } from '../../../../shared/rate-limit.ts';
import { readOrRefuse } from '../../../../shared/read-capped.ts';
import { localOwner, type Scope } from '../../../access/index.ts';
import type { RunService } from '../../engine/service.ts';
import { usesV2, WebhookConfig } from '../../nodes/trigger/webhook/spec.ts';
import type { WorkflowStore } from '../../store.ts';
import type { FailLock } from './fail-lock.ts';
import { rawQueryWithoutToken, verify, type ModeDeps, type ModeInput, type Verdict } from './modes.ts';
import type { ReplyWaiter } from './respond.ts';

export interface InboundV2 {
  queryKeys: number;
  dedupeMs: number;
  lock: FailLock;
  source: SourceOf;
  verifyService?: ModeDeps['verifyService'];
  reply?: { waiter: ReplyWaiter; maxMs: number };
}

export interface WebhookDeps {
  workflows: Pick<WorkflowStore, 'get' | 'version'>;
  runs: Pick<RunService, 'start'>;
  secret: ModeDeps['secret'];
  // The scope the webhook's secret is read in and its runs start under.
  scope: Scope;
  windowMs: number;
  bodyBytes: number;
  bodyTimeoutMs: number;
  now?: () => number;
  audit?: (detail: string, outcome: 'accepted' | 'refused', action?: 'webhook delivery' | 'webhook reply') => void;
  // Absent: only signed POST webhooks are taken.
  v2?: InboundV2;
  // Read on every call: the kill switch before anything is looked up, then the workflow's project's opt-in. A reason refuses.
  switchedOff?: () => string | null;
  gate?: (projectId: string | undefined) => string | null;
}

const SAME = 'No such webhook.';

export function queryOf(params: URLSearchParams, maxKeys: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of params) if (k !== 'token' && !(k in out) && Object.keys(out).length < maxKeys) out[k] = v;
  return out;
}

async function entryConfig(d: WebhookDeps, wid: string): Promise<{ cfg: WebhookConfig; active: boolean; projectId?: string } | null> {
  const found = await d.workflows.get(wid).catch(() => null);
  const versionId = found?.workflow.publishedVersionId;
  if (!found || !versionId) return null;
  const def = await d.workflows.version(wid, versionId).then((v) => v.definition).catch(() => null);
  const entry = def?.nodes.find((n) => n.id === def.entry);
  const parsed = entry?.type === 'trigger.webhook' ? WebhookConfig.safeParse(entry.config ?? {}) : null;
  return parsed?.success ? { cfg: parsed.data, active: found.workflow.active !== false, projectId: def?.settings?.projectId } : null;
}

// The order is the contract: capped body, the trigger's own config, proof, then state; nothing is started before the proof holds.
// The lockout only refuses bad proofs: behind a tunnel every caller shares one address, so a stranger must not lock out the real sender.
export function webhookRoutes(d: WebhookDeps): Hono {
  const app = new Hono();
  const now = d.now ?? Date.now;

  const handle = async (c: Context, method: 'POST' | 'GET') => {
    const wid = c.req.param('wid') ?? '';
    const at = now();
    let mode = 'signed';
    const refuse = (message: string, status: number, reason: string, code?: string): never => { d.audit?.(`${wid} ${mode} ${reason}: ${message}`, 'refused'); throw new HttpError(message, status, code); };
    const v2 = d.v2;
    const off = d.switchedOff?.();
    if (off) return refuse(SAME, 404, `off: ${off}`);
    if (method === 'GET' && !v2) return refuse(SAME, 404, 'off');
    const sourceKey = v2 ? `src:${wid}:${v2.source(c)}` : '';

    const url = new URL(c.req.url);
    const raw = method === 'POST' ? await readOrRefuse(c.req.raw.body, d.bodyBytes, d.bodyTimeoutMs, (m, s) => refuse(m, s, 'too-large')) : rawQueryWithoutToken(url.search);

    const found = await entryConfig(d, wid);
    if (!found) return refuse(SAME, 404, 'unknown');
    const { cfg } = found;
    mode = cfg.mode;
    if (!v2 && usesV2(cfg)) return refuse(SAME, 404, 'off');
    const closed = d.gate?.(found.projectId);
    if (closed) return refuse(SAME, 404, `off: ${closed}`);
    if (!cfg.methods.includes(method)) { c.header('Allow', cfg.methods.join(', ')); return refuse('This webhook does not take this method.', 405, 'method'); }

    const input: ModeInput = { method, header: (n) => c.req.header(n), query: url.searchParams, raw, url: c.req.url, now: at };
    const verdict: Verdict = await verify(cfg, input, { secret: d.secret, scope: d.scope, windowMs: d.windowMs, dedupeMs: v2?.dedupeMs ?? d.windowMs, verifyService: v2?.verifyService })
      .catch(() => ({ ok: false, status: 401, message: 'The call could not be checked, so it was refused.' }));
    if (!verdict.ok) {
      const lockedMs = v2?.lock.locked(sourceKey, at) ?? 0;
      if (lockedMs > 0) { c.header('Retry-After', String(Math.ceil(lockedMs / 1000))); return refuse('Too many bad proofs from this caller. Try again later.', 429, 'locked'); }
      if (verdict.status !== 404) v2?.lock.failed(sourceKey, at);
      return refuse(verdict.message, verdict.status, verdict.code === 'webhook-replay' ? 'replay' : verdict.status === 404 ? 'unknown' : 'bad-proof', verdict.code);
    }

    if (!found.active) return refuse('This workflow is switched off, so it takes no calls. Switch it on in ERZA to receive deliveries again.', 409, 'inactive', 'workflow-inactive');
    let body: unknown = null;
    if (method === 'POST' && raw) { try { body = JSON.parse(raw); } catch { return refuse('The body is not valid JSON.', 400, 'bad-body'); } }
    const query = v2 ? queryOf(url.searchParams, v2.queryKeys) : {};
    const runId = await d.runs.start({
      workflowId: wid, input: { body, ...(Object.keys(query).length ? { query } : {}) }, scope: d.scope, actor: localOwner(),
      trigger: { kind: 'webhook', id: verdict.delivery }, idempotencyKey: `webhook:${wid}:${verdict.delivery}`,
    });
    d.audit?.(`${wid} ${mode} accepted: delivery ${verdict.delivery}`, 'accepted');
    if (cfg.reply === 'wait' && v2?.reply) return v2.reply.waiter.answer(c, runId, Math.min(cfg.waitMs ?? v2.reply.maxMs, v2.reply.maxMs), (outcome) => d.audit?.(`${wid} reply ${outcome}: run ${runId}`, 'accepted', 'webhook reply'));
    return c.json({ runId }, 202);
  };

  app.post('/hooks/workflows/:wid', (c) => handle(c, 'POST'));
  app.get('/hooks/workflows/:wid', (c) => handle(c, 'GET'));
  return app;
}
