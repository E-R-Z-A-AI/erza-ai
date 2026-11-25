import { redactSecrets } from '../../../shared/redact.ts';
import type { GateRequest, StepRequest } from '../engine/port.ts';

// Shipped in the exported runner: no package imports.
export interface ModelPolicy { repairPrompt: string; fallbackMax: number; fallbackStatus: string; reasonChars: number }

export function statusMatcher(raw: string): (status: number) => boolean {
  const ranges = raw.split(',').map((part) => part.split('-').map((n) => Number(n.trim()))).map(([a, b]) => [a, b ?? a] as const);
  return (s) => ranges.some(([a, b]) => s >= a && s <= b);
}

const statusOf = (e: unknown): number | null => {
  const o = e as { status?: unknown; statusCode?: unknown } | null;
  const s = typeof o?.statusCode === 'number' ? o.statusCode : typeof o?.status === 'number' ? o.status : null;
  return s !== null && Number.isInteger(s) ? s : null;
};
const NETWORK = /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network/i;

// Only a provider that could not answer is worth another profile: a listed status, a network error or a provider timeout. A cancelled run never is.
export function isProviderFailure(e: unknown, signal: AbortSignal, statuses: (s: number) => boolean): boolean {
  if (signal.aborted) return false;
  const status = statusOf(e);
  if (status !== null) return statuses(status);
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } } | null;
  return err?.name === 'TimeoutError' || NETWORK.test(`${err?.message ?? ''} ${err?.cause?.code ?? ''} ${err?.cause?.message ?? ''}`);
}

export const reasonOf = (e: unknown, chars: number): string => redactSecrets(e instanceof Error ? e.message : String(e)).text.slice(0, chars);

export interface FallbackInput<T> {
  profileIds: string[];
  max: number;
  req: StepRequest;
  gate: (r: GateRequest) => Promise<string | null>;
  isProviderFailure: (e: unknown) => boolean;
  reasonChars: number;
  run: (profileId: string) => Promise<T>;
}

// Profiles in list order, each at most once. Every profile after the first passes the policy gate first, so a refused tier is skipped, never bypassed.
export async function withFallback<T>(p: FallbackInput<T>): Promise<{ result: T; profileId: string; attempts: number }> {
  const list = p.profileIds.slice(0, Math.max(1, p.max));
  if (list.length === 1) return { result: await p.run(list[0]), profileId: list[0], attempts: 1 };
  let last = 'no profile could be tried';
  let attempts = 0;
  for (const [i, profileId] of list.entries()) {
    if (i > 0) {
      const refused = await p.gate({ kind: 'model', profileId, runId: p.req.runId, nodeId: p.req.nodeId, scope: p.req.scope, projectId: p.req.projectId }).catch((e: unknown) => `the policy check failed: ${reasonOf(e, p.reasonChars)}`);
      if (refused) { p.req.emit({ kind: 'model-attempt', nodeId: p.req.nodeId, profileId, ok: false, skipped: 'policy', reason: reasonOf(refused, p.reasonChars) }); last = refused; continue; }
    }
    attempts += 1;
    try {
      const result = await p.run(profileId);
      p.req.emit({ kind: 'model-attempt', nodeId: p.req.nodeId, profileId, ok: true, reason: '' });
      return { result, profileId, attempts };
    } catch (e) {
      last = reasonOf(e, p.reasonChars);
      p.req.emit({ kind: 'model-attempt', nodeId: p.req.nodeId, profileId, ok: false, reason: last });
      if (!p.isProviderFailure(e)) throw e;
    }
  }
  throw new Error(`Every model profile failed (${attempts} tried); the last: ${last}`);
}
