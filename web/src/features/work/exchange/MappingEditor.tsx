import { CARD_STATUSES, type CardStatus } from '../../../../../contracts/board.ts';
import { CSV_COLUMNS, type CsvColumn, type Mapping } from '../../../../../contracts/exchange.ts';
import { Bidi } from '../../../shared/ui.tsx';

const FIELD_WORDS: Record<Exclude<CsvColumn, 'iteration'>, string> = {
  id: 'Id in this file', kind: 'Card or epic', title: 'Title', description: 'Description', status: 'Status', priority: 'Priority', labels: 'Labels', assignee: 'Assignee (kept as a label)',
  parent: 'Parent epic', blocked_by: 'Waits for', estimate_usd: 'Estimate in dollars', budget_usd: 'Budget in dollars', criteria: 'Done criteria', external_id: 'Outside id', external_url: 'Outside link',
};
const FIELDS = CSV_COLUMNS.filter((c): c is Exclude<CsvColumn, 'iteration'> => c !== 'iteration');
const LANDING: { value: CardStatus; label: string }[] = [
  { value: 'backlog', label: 'To do (backlog)' }, { value: 'todo', label: 'To do' }, { value: 'in_review', label: 'Review' }, { value: 'blocked', label: 'Blocked' },
];
const SELECT = 'h-9 w-full min-w-0 rounded-[14px] border border-field bg-bubble px-2.5 text-body text-ink';

export const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

// The file's columns on the left, the card field each feeds on the right; a status the file uses that no card status matches is asked for here.
export function MappingEditor({ columns, unmapped, mapping, onChange }: { columns: string[]; unmapped: string[]; mapping: Mapping; onChange: (m: Mapping) => void }) {
  const field = (column: string) => mapping.fields[keyOf(column)] ?? '';
  const setField = (column: string, value: string) => {
    const fields = { ...mapping.fields };
    if (value) fields[keyOf(column)] = value; else delete fields[keyOf(column)];
    onChange({ ...mapping, fields });
  };
  const setStatus = (value: string, to: string) => {
    const status = { ...mapping.status };
    if (to) status[keyOf(value)] = to as CardStatus; else delete status[keyOf(value)];
    onChange({ ...mapping, status });
  };
  return (
    <div className="space-y-3">
      <ul className="@container space-y-2" aria-label="Which column feeds which card field">
        {columns.map((c) => (
          <li key={c} className="grid grid-cols-1 gap-1 @sm:grid-cols-2 @sm:items-center @sm:gap-3">
            <label htmlFor={`map-${c}`} className="min-w-0 text-body text-ink [overflow-wrap:anywhere]"><Bidi>{c}</Bidi></label>
            <select id={`map-${c}`} value={field(c)} onChange={(e) => setField(c, e.target.value)} className={SELECT}>
              <option value="">Leave out</option>
              {FIELDS.map((f) => <option key={f} value={f}>{FIELD_WORDS[f]}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {unmapped.length > 0 && (
        <div className="space-y-2">
          <p className="text-note text-muted">These statuses are not matched yet. Pick where each lands. A closed one arrives in Review, so you still mark it done yourself.</p>
          <ul className="@container space-y-2" aria-label="Where each unmatched status lands">
            {unmapped.map((v) => (
              <li key={v} className="grid grid-cols-1 gap-1 @sm:grid-cols-2 @sm:items-center @sm:gap-3">
                <label htmlFor={`status-${v}`} className="min-w-0 text-body text-ink [overflow-wrap:anywhere]"><Bidi>{v}</Bidi></label>
                <select id={`status-${v}`} value={mapping.status[keyOf(v)] ?? ''} onChange={(e) => setStatus(v, e.target.value)} className={SELECT}>
                  <option value="">Skip these rows</option>
                  {LANDING.filter((l) => CARD_STATUSES.includes(l.value)).map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
