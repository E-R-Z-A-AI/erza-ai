import { emptyUsage, addUsage, type SessionRecord } from '../../../../contracts/api.ts';

export function sessionUse(r: SessionRecord): { costUsd: number | null; tokens: { input: number; output: number } | null } {
  const u = emptyUsage();
  for (const e of r.events) if (e.kind === 'result') addUsage(u, r.provider, e);
  return { costUsd: u.costUsd, tokens: u.inputTokens === null && u.outputTokens === null ? null : { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0 } };
}
