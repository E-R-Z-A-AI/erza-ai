import { randomUUID } from 'node:crypto';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError } from '../../../shared/http.ts';
import type { RateLimiter } from '../../../shared/rate-limit.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { fenceUntrusted } from '../../../shared/untrusted.ts';
import { localOwner, type Scope } from '../../access/index.ts';
import { asResult } from '../agent/tools/handle.ts';
import type { RuntimeBindings } from '../engine/port.ts';
import { listActions, type CatalogueDeps } from './catalogue.ts';
import type { ExposureStore } from './exposure-store.ts';
import { parseActionId } from './id.ts';
import type { ActionDescriptor } from './port.ts';

export interface BridgeDeps {
  enabled: boolean;
  // The scope whose exposed actions are listed and run.
  scope: Scope;
  catalogue: CatalogueDeps;
  store: Pick<ExposureStore, 'isExposed' | 'list'>;
  service?: NonNullable<RuntimeBindings['service']>;
  limiter: Pick<RateLimiter, 'take'>;
  limits: { timeoutMs: number; argChars: number; outputChars: number; labelChars: number };
  audit: Audit;
}

// Nobody is there to approve a call from outside, so only an exposed connected-app action with no risk can run; anything unsure is refused.
const callable = (a: ActionDescriptor | undefined): string | null => {
  if (!a) return 'unavailable';
  if (a.unavailable) return 'unavailable';
  if (a.risk !== null) return 'risky';
  return a.id.startsWith('service:') ? null : 'kind';
};

export async function exposedActions(d: BridgeDeps): Promise<ActionDescriptor[]> {
  if (!d.enabled) return [];
  const exposed = new Set(await d.store.list(d.scope));
  return (await listActions(d.catalogue, d.scope)).filter((a) => exposed.has(a.id) && callable(a) === null);
}

export async function callExposed(d: BridgeDeps, call: { id: unknown; args: unknown; caller: string; projectId: string }): Promise<string> {
  const id = typeof call.id === 'string' ? call.id : '';
  const refuse = (code: string, message: string, status: number): never => {
    d.audit({ actor: 'agent', area: 'workflows', action: 'action.refused', detail: `${id.slice(0, 200) || 'no id'}: ${code}`, outcome: 'refused' });
    throw new HttpError(message, status, `action-${code}`);
  };
  if (!d.enabled) return refuse('switch-off', 'Calling actions from outside is off (ACC_ACTION_EXPOSE_ENABLED).', 403);
  let wait: number;
  try { wait = d.limiter.take(call.caller); } catch { return refuse('rate', 'The call could not be checked, so it was refused.', 503); }
  if (wait > 0) return refuse('rate', `Too many action calls. Try again in ${wait} seconds.`, 429);
  const parsed = parseActionId(id);
  if (!parsed) return refuse('malformed', 'That is not an action id.', 400);
  const args = call.args ?? {};
  if (typeof args !== 'object' || Array.isArray(args)) return refuse('malformed', 'args must be an object.', 400);
  const argsText = JSON.stringify(args);
  if (argsText.length > d.limits.argChars) return refuse('too-large', `The arguments are longer than ${d.limits.argChars} characters (ACC_ACTION_ARG_CHARS).`, 413);
  const exposed = await d.store.isExposed(id, d.scope).catch(() => null);
  if (exposed === null) return refuse('store', 'Whether this action is offered could not be checked, so it was refused.', 503);
  if (!exposed) return refuse('not-exposed', 'This action is not offered to outside tools.', 403);
  const found = (await listActions(d.catalogue, d.scope)).find((a) => a.id === id);
  const why = callable(found);
  if (why) return refuse(why, why === 'risky' ? 'This action can send, delete or share, and nobody is here to approve it, so it cannot be called from outside.' : 'This action cannot be called from outside now.', 403);
  if (parsed.kind !== 'service' || !d.service) return refuse('kind', 'This action cannot be called from outside now.', 403);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), d.limits.timeoutMs);
  try {
    const input = Object.fromEntries(Object.entries(args as Record<string, unknown>).map(([k, v]) => [k, { value: v }]));
    const serviceId = d.catalogue.services.connections().find((c) => c.id === parsed.connectionId)?.service;
    if (!serviceId) return refuse('unavailable', 'This action cannot be called from outside now.', 403);
    const out = await d.service({ runId: `external:${randomUUID()}`, nodeId: 'external', attempt: 1, scope: d.scope, runAs: localOwner().id, projectId: call.projectId, emit: () => {}, signal: ctl.signal, workflowId: 'external', connectionId: parsed.connectionId, service: serviceId, action: parsed.action, input, approved: false });
    if (out.kind !== 'done') return refuse('risky', 'This action asked for an approval, so it cannot be called from outside.', 403);
    const text = fenceUntrusted(asResult(out.result, d.limits.outputChars), id, d.limits.labelChars);
    d.audit({ actor: 'agent', area: 'workflows', action: 'action.called.external', detail: `${id}: ok, ${argsText.length} chars in, ${text.length} out`, outcome: 'ran' });
    return text;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    d.audit({ actor: 'agent', area: 'workflows', action: 'action.called.external', detail: `${id}: failed`, outcome: 'failed' });
    throw new HttpError(ctl.signal.aborted ? `The action did not finish within ${d.limits.timeoutMs} ms.` : `The action failed: ${redactSecrets(e instanceof Error ? e.message : String(e)).text}`, 502);
  } finally { clearTimeout(timer); }
}
