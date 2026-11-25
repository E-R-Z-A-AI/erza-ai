import type { EffortProfile, EffortSuggestion, PlanSuggestion, PointerItem, RiskFlag, TaskKind } from '../../../../contracts/api.ts';

// byKind: profile ids per task kind, plus 'risky' for a flagged request and 'unknown' as the fallback.
// A suggestion only: the person's pick always wins, and it never touches the permission mode.
export function suggestEffort(kind: TaskKind, risk: RiskFlag[], profiles: EffortProfile[], byKind: Record<string, string>): EffortSuggestion | null {
  const find = (id: string) => profiles.find((p) => p.id === id);
  const flagged = risk.length > 0 && byKind.risky ? find(byKind.risky) : undefined;
  const chosen = flagged ?? find(byKind[kind] ?? byKind.unknown ?? '');
  if (!chosen) return null;
  const reason = flagged ? `the request mentions "${risk[0].word}" (${risk[0].flag})` : kind === 'unknown' ? 'the kind of work is unclear' : `it is ${kind} work`;
  return { profile: chosen.id, effort: chosen.effort, reason };
}

// A suggestion only: the person accepts it in the composer, and nothing starts without that.
export function suggestPlan(on: boolean, kind: TaskKind, risk: RiskFlag[], pointer: PointerItem[], filesAtLeast: number): PlanSuggestion | null {
  if (!on || (kind !== 'plan' && kind !== 'change')) return null;
  if (risk.length) return { reason: `the request mentions "${risk[0].word}" (${risk[0].flag})` };
  const files = pointer.filter((p) => p.type === 'file').length;
  return files >= filesAtLeast ? { reason: `it may touch ${files} files` } : null;
}
