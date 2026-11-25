import type { AgentSettings, AgentStepRequest, RuntimeBindings } from '../engine/port.ts';
import type { GrantStore } from '../engine/grant-store.ts';
import type { AgentToolHandle } from './tools/index.ts';

export interface AuthorityDeps { gate: RuntimeBindings['gate']; threeWay?: RuntimeBindings['threeWay']; taint?: RuntimeBindings['taint']; grants?: Pick<GrantStore, 'active'> }
export type Decision = { type: 'denied'; reason: string } | 'approved' | 'user-approval';

// What one tool call may do: the policy gate and the person's own off switch first, then what ERZA never runs, then the step's approval policy; a remembered approval stands in for a person only where the policy would have asked.
export async function authorize(h: AgentToolHandle, args: unknown, req: AgentStepRequest, d: AuthorityDeps): Promise<Decision> {
  const gating = { kind: h.gate.kind, ...(h.gate.tool ? { tool: h.gate.tool } : {}), toolKey: h.grantKey, runId: req.runId, nodeId: req.nodeId, scope: req.scope, projectId: req.projectId, profileId: req.profileId };
  const refusal = await d.gate(gating);
  if (refusal) return { type: 'denied', reason: refusal };
  if (h.denied) return { type: 'denied', reason: h.denied };
  const never = h.refuse?.(args);
  if (never) return { type: 'denied', reason: never };
  const permit = await d.threeWay?.(gating);
  await d.taint?.(req, h.gate.kind);
  if (permit) return 'user-approval';
  const s: AgentSettings = req.settings ?? {};
  const policy = h.approval === 'inherit' ? (s.defaultApproval ?? 'risky') : h.approval;
  if (policy === 'never') return 'approved';
  if (policy === 'risky' && !h.risky(args)) return 'approved';
  if (s.remember && (await d.grants?.active(req.workflowId, h.grantKey))) return 'approved';
  return 'user-approval';
}

// The tools of an approval the person approved to remember: a grant never covers a tool the policy gate refuses, whatever was asked.
export async function grantable(handles: Map<string, AgentToolHandle>, keys: (string | undefined)[], req: AgentStepRequest, gate: AuthorityDeps['gate']): Promise<string[]> {
  const out: string[] = [];
  for (const h of handles.values()) {
    if (!keys.includes(h.grantKey)) continue;
    const refusal = await gate({ kind: h.gate.kind, ...(h.gate.tool ? { tool: h.gate.tool } : {}), toolKey: h.grantKey, runId: req.runId, nodeId: req.nodeId, scope: req.scope, projectId: req.projectId, profileId: req.profileId });
    if (!refusal && !h.denied) out.push(h.grantKey);
  }
  return out;
}
