import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import type { WorkflowDefinition } from '../../../../../../contracts/workflows.ts';
import { checkSigned, replayGuard, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../webhook-sign.ts';
import { logLine } from '../chat/log.ts';
import type { RunnerConfig } from '../config.ts';
import type { Host } from '../host.ts';
import type { FileRunStore } from '../store.ts';
import { HttpError, readRaw, send } from './limits.ts';

export interface HookDeps { host: Host; def: WorkflowDefinition; store: FileRunStore; env: NodeJS.ProcessEnv }

const NONE = 'Not found.';
const RESUME = /^\/hooks\/workflows\/runs\/([A-Za-z0-9_-]{1,80})\/resume\/([\w.-]{1,80})$/;
const header = (req: http.IncomingMessage, name: string): string => { const v = req.headers[name]; return typeof v === 'string' ? v : ''; };

// Signed like ERZA's own webhooks, with a secret from the environment that the step names; the signature is the only way in.
export function hookRoutes(d: HookDeps, config: RunnerConfig): (req: http.IncomingMessage, res: http.ServerResponse, path: string) => Promise<boolean> {
  const fresh = replayGuard(config.webhookWindowMs);
  const entry = d.def.nodes.find((n) => n.id === d.def.entry);
  const startConfig = entry?.type === 'trigger.webhook' ? entry.config as { secret: string; mode?: string } : null;
  // Only the signed mode is exported; a bundle with any other mode gets no start route rather than a secret misread as a signing key.
  const startSecret = startConfig && (startConfig.mode ?? 'signed') === 'signed' ? startConfig.secret : null;
  const waitSecret = (nodeId: string): string | null => { const n = d.def.nodes.find((x) => x.id === nodeId); return n?.type === 'flow.wait_event' ? (n.config as { secret: string }).secret : null; };

  return async (req, res, path) => {
    const resume = RESUME.exec(path);
    if (path !== '/hooks/start' && !resume) return false;
    const refuse = (status: number, message: string) => { logLine('hook.refused', { status }); send(res, status, { error: message }, status === 413 || status === 408 ? { connection: 'close' } : {}); return true; };
    if (req.method !== 'POST') return refuse(405, 'POST only.');
    const name = resume ? waitSecret(resume[2]!) : startSecret;
    const secret = name ? d.env[name] || null : null;
    if (!secret) return refuse(404, NONE);
    let raw: string;
    try { raw = await readRaw(req, config); } catch (e) { return refuse(e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : 'The body could not be read.'); }
    const check = checkSigned({ timestamp: header(req, WEBHOOK_TIMESTAMP), delivery: header(req, WEBHOOK_DELIVERY), signature: header(req, WEBHOOK_SIGNATURE) }, secret, raw, config.webhookWindowMs, Date.now());
    if (!check.ok) return refuse(check.status, check.message);
    let body: unknown = null;
    if (raw) { try { body = JSON.parse(raw); } catch { return refuse(400, 'The body is not valid JSON.'); } }
    if (resume) {
      const [, runId, nodeId] = resume;
      const run = d.store.get(runId!);
      const waiting = run?.status === 'waiting' && Object.values(run.interrupts).some((i) => i.state === 'open' && i.nodeId === nodeId && i.waits?.kind === 'event');
      if (!waiting) return refuse(404, NONE);
      if (!fresh(header(req, WEBHOOK_SIGNATURE))) return refuse(409, 'This delivery was already taken.');
      logLine('hook.accepted', { run: runId!, node: nodeId! });
      void d.host.event(runId!, nodeId!, body, () => {}).catch(() => {});
      return send(res, 202, { runId }), true;
    }
    if (!fresh(header(req, WEBHOOK_SIGNATURE))) return refuse(409, 'This delivery was already taken.');
    const key = `webhook:${check.delivery}`;
    const held = d.store.byKey(key);
    if (held) return send(res, 202, { runId: held }), true;
    const runId = randomUUID();
    logLine('hook.accepted', { run: runId });
    void d.host.start({ body }, () => {}, { runId, idempotencyKey: key }).catch(() => {});
    return send(res, 202, { runId }), true;
  };
}
