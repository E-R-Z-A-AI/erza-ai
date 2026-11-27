import type { EvidenceFile, EvidenceResponse } from '../../../../contracts/api.ts';

// One review over everything a card's sessions did: a reviewer step changes no files, so the latest session alone would hide the build.
export function combineEvidence(list: EvidenceResponse[]): EvidenceResponse | null {
  const last = list.at(-1);
  if (!last) return null;
  if (list.length === 1) return last;
  const files = new Map<string, EvidenceFile>();
  for (const f of list.flatMap((e) => e.files)) {
    const have = files.get(f.path);
    if (!have || have.state === 'unchanged' || have.state === 'unknown') files.set(f.path, f);
  }
  return {
    ...last,
    files: [...files.values()],
    totals: { added: list.reduce((n, e) => n + e.totals.added, 0), removed: list.reduce((n, e) => n + e.totals.removed, 0) },
    commands: list.flatMap((e) => e.commands), commandsOmitted: list.reduce((n, e) => n + e.commandsOmitted, 0),
    checks: list.flatMap((e) => e.checks),
    afterChange: list.map((e) => e.afterChange).findLast((a) => a !== null) ?? null,
  };
}
