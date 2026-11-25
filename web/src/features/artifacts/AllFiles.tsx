import { FileText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Artifact, ArtifactOriginKind, ArtifactsResponse } from '../../../../contracts/api.ts';
import { FILE_KINDS, kindOf } from '../../shared/fileKind.ts';
import { settings } from '../../shared/settings.ts';
import { ORIGIN } from '../../shared/status.ts';
import { EmptyState, Filter, Notice, SearchInput, Skeleton } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { useResource } from '../../shared/useResource.ts';
import { ArtifactList } from './ArtifactList.tsx';
import type { GroupBy } from './grouping.ts';

const ORIGINS = (Object.keys(ORIGIN) as ArtifactOriginKind[]).map((value) => ({ value, label: ORIGIN[value].label }));
const GROUPS: { value: GroupBy; label: string }[] = [
  { value: 'folder', label: 'Folder' }, { value: 'origin', label: 'Origin' }, { value: 'kind', label: 'File type' }, { value: 'none', label: 'No grouping' },
];
const SORTS = [{ value: 'recent', label: 'Newest first' }, { value: 'name', label: 'Name' }, { value: 'size', label: 'Largest first' }];
const CONTROL = 'min-w-[9rem] flex-1 sm:flex-none';

// Every file of the project, for finding one: search, type, origin, grouping and order are kept while the app is open.
export function AllFiles({ projectId, selected, onOpen, refreshed }: { projectId: string; selected: string | null; onOpen: (a: Artifact) => void; refreshed: number }) {
  const [query, setQuery] = useKept('artifacts:q', '');
  const [asked, setAsked] = useState(query);
  const [type, setType] = useKept('artifacts:type', '');
  const [origin, setOrigin] = useKept('artifacts:origin', '');
  const [sort, setSort] = useKept('artifacts:sort', 'recent');
  const [groupBy, setGroupBy] = useKept<GroupBy>('artifacts:group', 'folder');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query), settings.searchDebounceMs);
    return () => clearTimeout(timer);
  }, [query]);
  const { data, error, reload } = useResource<ArtifactsResponse>(`/api/projects/${projectId}/artifacts?${new URLSearchParams({ q: asked, type, origin, sort })}`);
  useEffect(() => { if (refreshed) void reload(); }, [refreshed, reload]);
  const typeOptions = useMemo(() => Object.values(FILE_KINDS).flatMap((kind) => {
    const options = (data?.types ?? []).filter((t) => kindOf(t.value).id === kind.id).map((t) => ({ value: t.value, label: `${t.value === 'file' ? 'no extension' : t.value} (${t.count})` }));
    return options.length ? [{ group: kind.label, options }] : [];
  }), [data?.types]);
  const filtered = !!(asked || type || origin);
  const capped = data && data.total > data.artifacts.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 surface rounded-panel p-3" role="search">
        <SearchInput value={query} onChange={setQuery} placeholder="Search file names and folders" label="Search files" />
        <Filter label="Type" value={type} onChange={setType} options={typeOptions} all="Any type" className={CONTROL} />
        <Filter label="Origin" value={origin} onChange={setOrigin} options={ORIGINS} all="Any origin" className={CONTROL} />
        <Filter label="Group by" value={groupBy} onChange={(v) => setGroupBy(v as GroupBy)} options={GROUPS} all={null} className={CONTROL} />
        <Filter label="Sort" value={sort} onChange={setSort} options={SORTS} all={null} className={CONTROL} />
      </div>
      {error && <Notice tone="bad" title="Could not read the folder" onRetry={() => void reload()}>{error}</Notice>}
      {data?.truncated && <Notice tone="neutral" title="Large folder">Only the first {data.scanned.toLocaleString()} entries were read, top folders first, so deep files may be missing here.</Notice>}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="flex items-baseline gap-2 text-heading font-semibold">{filtered ? 'Matching files' : 'Files'} <span className="text-body font-normal text-faint tabular-nums">{data ? `${data.artifacts.length.toLocaleString()} of ${data.total.toLocaleString()}` : ''}</span></h2>
        {capped && <span className="text-meta text-muted">Showing the first {data.artifacts.length.toLocaleString()} in this order. Search, or pick a type or origin, to reach the rest.</span>}
      </div>
      {!data && !error && <Skeleton shape="rows" label="Reading the folder…" />}
      {data && data.artifacts.length === 0 && (filtered
        ? <EmptyState icon={FileText} title="No file matches.">Try part of a file or folder name, or set Type and Origin back to any.</EmptyState>
        : <EmptyState icon={FileText} title="This folder has no files yet.">What a chat writes here shows up under Lately, with the request that made it.</EmptyState>)}
      {data && data.artifacts.length > 0 && <ArtifactList artifacts={data.artifacts} groupBy={groupBy} selected={selected} onOpen={onOpen} />}
      <p className="text-note text-muted">Recorded output means a chat's file tool reported writing that exact file and it has not changed since. A file changed by a command, an editor or another program is at most observed during a chat. Credential files are never listed, and values that look like credentials are hidden wherever file text is shown.</p>
    </div>
  );
}
