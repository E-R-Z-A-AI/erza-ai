import type { RunItem } from '../../../../../contracts/workflows.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { MapItemRow } from './map-store.ts';

// An item's label as an approval card or a session title shows it: one line, secrets hidden, cut.
export function itemLabelOf(value: unknown, chars: number): string | null {
  if (value === null || value === undefined) return null;
  const flat = redactSecrets((typeof value === 'string' ? value : JSON.stringify(value)).replace(/\s+/g, ' ').trim()).text;
  if (!flat) return null;
  return flat.length > chars ? `${flat.slice(0, chars)}...` : flat;
}

// Ids, status and cost only; the error is hidden like a run failure.
export function runItemOf(row: MapItemRow, costUsd: number | null): RunItem | null {
  if (row.state === 'new') return null;
  const status = row.state === 'started' ? 'running' : row.state;
  return { index: row.idx, label: row.label, status, runId: row.child, costUsd, error: row.error === null ? null : redactSecrets(row.error).text, cardId: row.facts?.cardId ?? null, attempts: row.attempts };
}
