import { CARD_PRIORITIES, CARD_STATUSES, type BoardQuery, type CardPriority, type CardStatus } from '../../../../contracts/board.ts';
import { Filter, SearchInput } from '../../shared/ui.tsx';
import { PRIORITY_LABEL } from './CardBadges.tsx';
import { STATUS_WORDS } from './columns.ts';

export interface BoardFilters { q: string; status: string; priority: string; label: string; assignee: string; blocked: string; round: string }
export const NO_FILTERS: BoardFilters = { q: '', status: '', priority: '', label: '', assignee: '', blocked: '', round: '' };
export const filterCount = (f: BoardFilters): number => Object.values(f).filter(Boolean).length;
export const filtering = (f: BoardFilters): boolean => Object.values(f).some(Boolean);

export function toQuery(f: BoardFilters): BoardQuery {
  return {
    ...(f.q.trim() ? { q: f.q.trim() } : {}), ...(f.status ? { status: f.status === 'todo' ? ['todo', 'backlog'] : [f.status as CardStatus] } : {}), ...(f.priority ? { priority: [f.priority as CardPriority] } : {}),
    ...(f.label ? { label: f.label } : {}), ...(f.assignee ? { assignee: f.assignee } : {}), ...(f.blocked ? { blocked: f.blocked === 'yes' } : {}),
  };
}

// Search is the box the "/" key reaches; the rest narrow what the three views show.
export function FilterBar({ filters, onChange, labels, assignees, roundRunning = false }: { filters: BoardFilters; onChange: (f: BoardFilters) => void; labels: string[]; assignees: { value: string; label: string }[]; roundRunning?: boolean }) {
  const set = (key: keyof BoardFilters) => (value: string) => onChange({ ...filters, [key]: value });
  return (
    <div role="search" aria-label="Filter cards" className="flex flex-wrap items-end gap-3">
      <SearchInput value={filters.q} onChange={set('q')} placeholder="Search cards" label="Search cards" />
      <Filter label="Status" value={filters.status} onChange={set('status')} options={CARD_STATUSES.filter((s) => s !== 'backlog').map((s) => ({ value: s, label: STATUS_WORDS[s] }))} all="Any status" />
      <Filter label="Priority" value={filters.priority} onChange={set('priority')} options={CARD_PRIORITIES.filter((p) => p !== 'none').map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} all="Any priority" />
      <Filter label="Label" value={filters.label} onChange={set('label')} options={labels} all="Any label" />
      <Filter label="Assignee" value={filters.assignee} onChange={set('assignee')} options={assignees} all="Anyone" />
      {roundRunning && (
        <label className="inline-flex h-9 items-center gap-2 text-note text-muted">
          <input type="checkbox" className="size-4" checked={filters.round === '1'} onChange={(e) => set('round')(e.target.checked ? '1' : '')} />This round only
        </label>
      )}
      <Filter label="Waiting" value={filters.blocked} onChange={set('blocked')} options={[{ value: 'yes', label: 'Waiting for another card' }, { value: 'no', label: 'Not waiting' }]} all="Either" />
    </div>
  );
}
