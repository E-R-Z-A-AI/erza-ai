import type { ExternalConversion, NodeReport } from '../../../../../contracts/external-import.ts';
import type { Dropped } from '../source/scan.ts';

export type Report = Pick<ExternalConversion, 'name' | 'nodes' | 'counts' | 'checklist'>;

const firstLine = (text: string) => text.split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? '';

// Counts by outcome, notes cut to the configured number, and one checklist without repeats.
export function reportOf(name: string, nodes: NodeReport[], dropped: number, lines: { notes: string[]; secrets: Dropped[]; steps: string[] }, maxNotes: number): Report {
  const counts = { converted: 0, changed: 0, placeholder: 0, dropped };
  for (const n of nodes) if (!n.notes.some((x) => x.startsWith('dropped:'))) counts[n.outcome]++;
  const checklist = [
    ...(lines.notes.length ? [firstLine(lines.notes[0]!)].filter(Boolean) : []),
    ...lines.secrets.map((s) => `A value that looked like a secret was dropped from "${s.node}" (${s.at}); put the real value in the vault and refer to it as {{secret.NAME}}.`),
    ...lines.steps,
  ];
  const cut = nodes.map((n) => (n.notes.length > maxNotes ? { ...n, notes: [...n.notes.slice(0, maxNotes - 1), `and ${n.notes.length - maxNotes + 1} more notes`] } : n));
  return { name, nodes: cut, counts, checklist: [...new Set(checklist)] };
}
