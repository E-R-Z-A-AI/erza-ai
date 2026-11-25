import type { ProjectListItem } from '../../../../contracts/api.ts';
import { projectName } from '../../shared/personalSpace.ts';
import { SOURCE_NAME, type SourceKey } from './model.ts';

export interface MemoryFilter { project: string; source: SourceKey | 'any' }
export const NO_FILTER: MemoryFilter = { project: 'any', source: 'any' };
export const isFiltering = (f: MemoryFilter) => f.project !== 'any' || f.source !== 'any';

type Item = { projectId: string | null; by: SourceKey };
export const matches = (f: MemoryFilter, item: Item) =>
  (f.project === 'any' || (f.project === 'all' ? item.projectId === null : item.projectId === f.project)) && (f.source === 'any' || f.source === item.by);

const SELECT = 'h-9 rounded-box border border-field bg-paper px-2.5 text-body text-ink';

export function FilterBar({ items, filter, onChange, projects }: { items: Item[]; filter: MemoryFilter; onChange: (f: MemoryFilter) => void; projects: ProjectListItem[] | null }) {
  const ids = [...new Set(items.flatMap((i) => (i.projectId === null ? [] : [i.projectId])))];
  const sources = (Object.keys(SOURCE_NAME) as SourceKey[]).filter((s) => items.some((i) => i.by === s));
  const count = (f: Partial<MemoryFilter>) => items.filter((i) => matches({ ...NO_FILTER, ...f }, i)).length;
  const projectKinds = ids.length + (items.some((i) => i.projectId === null) ? 1 : 0);
  if (projectKinds < 2 && sources.length < 2 && !isFiltering(filter)) return null;
  return (
    <div role="group" aria-label="Filter memories" className="flex flex-wrap items-center gap-3 text-meta text-muted">
      <label className="flex items-center gap-2">Project
        <select className={SELECT} value={filter.project} onChange={(e) => onChange({ ...filter, project: e.target.value })}>
          <option value="any">Any project ({items.length})</option>
          <option value="all">All projects ({count({ project: 'all' })})</option>
          {ids.map((id) => <option key={id} value={id}>{projectName(id, projects)} ({count({ project: id })})</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2">Source
        <select className={SELECT} value={filter.source} onChange={(e) => onChange({ ...filter, source: e.target.value as MemoryFilter['source'] })}>
          <option value="any">Any source</option>
          {sources.map((s) => <option key={s} value={s}>{SOURCE_NAME[s]} ({count({ source: s })})</option>)}
        </select>
      </label>
      {isFiltering(filter) && <button type="button" className="text-live hover:underline" onClick={() => onChange(NO_FILTER)}>Clear</button>}
    </div>
  );
}
