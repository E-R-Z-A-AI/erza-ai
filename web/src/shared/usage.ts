import type { SessionRecord, TaskSpend, UsageTotals } from '../../../contracts/api.ts';

const names = (ids: string[], name: (id: string) => string) => ids.map(name).join(', ');

export function costText(u: UsageTotals, name: (id: string) => string): string {
  const missing = u.costNotReportedBy.length ? `not reported by ${names(u.costNotReportedBy, name)}` : '';
  if (u.costUsd === null) return missing || 'no result yet';
  return `$${u.costUsd.toFixed(u.costUsd < 1 ? 3 : 2)}${missing ? `, ${missing}` : ''}`;
}

// Runtimes count cache re-reads inside input; adding them in would make a long session look many times bigger.
export function tokenWords(t: { input: number; cached: number; output: number }, format: (n: number) => string = (n) => n.toLocaleString()): string {
  const fresh = Math.max(0, t.input - t.cached);
  const counted = `${format(fresh + t.output)} tokens (${format(fresh)} new in, ${format(t.output)} out)`;
  return t.cached > 0 ? `${counted} · ${format(t.cached)} re-read from cache` : counted;
}

export function tokensText(u: UsageTotals, name: (id: string) => string): string {
  const missing = u.tokensNotReportedBy.length ? `not reported by ${names(u.tokensNotReportedBy, name)}` : '';
  if (u.inputTokens === null && u.outputTokens === null) return missing || 'no result yet';
  const counted = tokenWords({ input: u.inputTokens ?? 0, cached: u.cachedTokens ?? 0, output: u.outputTokens ?? 0 });
  return missing ? `${counted}, ${missing}` : counted;
}

export function taskSpendText(t: TaskSpend): string {
  const n = `${t.sessions} chat${t.sessions === 1 ? '' : 's'}`;
  return t.costUsd === null ? `cost not reported, ${n}` : `$${t.costUsd.toFixed(t.costUsd < 1 ? 3 : 2)} across ${n}`;
}

export function modelText(r: Pick<SessionRecord, 'requestedModel' | 'observedModel'>): string | null {
  if (!r.requestedModel && !r.observedModel) return null;
  if (!r.observedModel) return `asked ${r.requestedModel}`;
  return r.requestedModel ? `asked ${r.requestedModel}, agent reports ${r.observedModel}` : `agent reports ${r.observedModel}`;
}
