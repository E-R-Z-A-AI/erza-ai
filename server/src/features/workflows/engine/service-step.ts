import type { Policy } from '../../access/index.ts';
import { RISK_TEXT as VERB, type ServiceCalls } from '../../connections/index.ts';
import { egressRefusal } from './http-step.ts';
import type { GrantStore } from './grant-store.ts';
import type { Field, RuntimeBindings, StepRequest } from './port.ts';

export interface ServiceStepDeps {
  calls: Pick<ServiceCalls, 'describe' | 'execute'>;
  policy: (req: StepRequest) => Promise<Policy>;
  grants?: Pick<GrantStore, 'active'>;
  rememberHours?: number;
  placed?: (connectionId: string, projectId: string | null) => string | null;
}

const plain = (input: Record<string, Field>) => Object.fromEntries(Object.entries(input).map(([k, f]) => [k, 'literal' in f ? f.literal : f.value]));

// The policy and the approval come before the call; the token is added inside ServiceCalls and never returned.
export function serviceStep(d: ServiceStepDeps): NonNullable<RuntimeBindings['service']> {
  return async (req) => {
    const unplaced = d.placed?.(req.connectionId, req.projectId);
    if (unplaced) throw new Error(unplaced);
    const input = plain(req.input);
    const call = d.calls.describe(req.connectionId, req.service, req.action, input);
    const policy = await d.policy(req);
    const tier = policy.deniedTiers.find((t) => t === 'network' || t === 'external');
    if (tier) throw new Error(`Policy denies the ${tier} tier, and ${call.service} is reached over the network.`);
    for (const url of [call.url, ...(call.hosts ?? []).map((h) => `https://${h}/`)]) {
      const refusal = egressRefusal(url, policy);
      if (refusal) throw new Error(refusal);
    }
    const key = `service:${req.connectionId}/${req.action}`;
    if (call.risky && !req.approved && !(await d.grants?.active(req.workflowId, key))) {
      return { kind: 'needs-approval', question: `Run "${call.title}" on ${call.service}? It would ${VERB[call.risky]}. Input: ${call.preview}`, risk: `Runs "${call.title}" on ${call.service}: it would ${VERB[call.risky]}.`, ...(d.grants && d.rememberHours ? { remember: { hours: d.rememberHours, key } } : {}) };
    }
    const out = await d.calls.execute(req.connectionId, req.service, req.action, input, req.signal, { scope: req.scope, runId: req.runId, nodeId: req.nodeId });
    if (out.failure) throw new Error(out.failure);
    return { kind: 'done', result: out.output };
  };
}

export type SignedRequest = StepRequest & { connectionId: string; method: string; url: string; body?: unknown };
export type SignedRequestBinding = (req: SignedRequest) => Promise<{ status: number; ok: boolean; body: unknown }>;

// A request signed with a connected account passes the same placement and policy checks as a service step; the login is added inside ServiceCalls.
export function signedRequestStep(d: { calls: Pick<ServiceCalls, 'signRequest'>; policy: ServiceStepDeps['policy']; placed?: ServiceStepDeps['placed'] }): SignedRequestBinding {
  return async (req) => {
    const unplaced = d.placed?.(req.connectionId, req.projectId);
    if (unplaced) throw new Error(unplaced);
    const policy = await d.policy(req);
    const tier = policy.deniedTiers.find((t) => t === 'network' || t === 'external');
    if (tier) throw new Error(`Policy denies the ${tier} tier, and a web request is reached over the network.`);
    const refusal = egressRefusal(req.url, policy);
    if (refusal) throw new Error(refusal);
    const body = req.body === undefined ? undefined : typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    return d.calls.signRequest(req.connectionId, { method: req.method, url: req.url, ...(body === undefined ? {} : { body }) }, req.signal);
  };
}
