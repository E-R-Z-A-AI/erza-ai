import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { BranchChanges } from '../../../../contracts/changes.ts';
import { Filter, Notice, PathText, Skeleton } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { DiffText } from '../isolation/index.ts';

const sizeOf = (f: BranchChanges['files'][number]): string => (f.binary ? 'binary' : f.added === null ? 'large' : `+${f.added} −${f.removed}`);

export function ChangesView({ projectId, branch }: { projectId: string; branch?: string }) {
  const [picked, setPicked] = useState('');
  const [base, setBase] = useState('');
  const query = new URLSearchParams();
  if (branch ?? picked) query.set('branch', branch ?? picked);
  if (base) query.set('base', base);
  const { data, error, reload } = useResource<BranchChanges>(`/api/projects/${projectId}/changes?${query}`);
  const options = (data?.branches ?? []).map((b) => ({ value: b, label: b }));

  return (
    <section aria-label="Changes" className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {!branch && <Filter label="Branch" value={picked} onChange={setPicked} options={options} all="Current branch" />}
        <Filter label="Compare with" value={base} onChange={setBase} options={options} all={data?.base ? `Detected: ${data.base}` : 'Detected main branch'} />
      </div>
      {error && <Notice tone="bad" title="Could not read the changes" onRetry={() => void reload()}>{error}</Notice>}
      {!data && !error && <Skeleton rows={2} label="Reading the changes…" />}
      {data?.note && <p className="text-note text-muted">{data.note}</p>}
      {data && data.files.length > 0 && (
        <>
          <p className="text-meta font-medium text-muted">
            <code>{data.branch}</code> against <code>{data.base}</code>: {data.files.length} {data.files.length === 1 ? 'file' : 'files'}, +{data.files.reduce((n, f) => n + (f.added ?? 0), 0)} −{data.files.reduce((n, f) => n + (f.removed ?? 0), 0)}
          </p>
          <ul className="space-y-1">
            {data.files.map((f) => (
              <li key={f.path}>
                <details className="group rounded-box border border-rule bg-sunk">
                  <summary className="flex cursor-pointer items-baseline gap-1.5 px-2 py-1 select-none">
                    <ChevronRight aria-hidden className="size-3.5 shrink-0 self-center text-muted transition-transform group-open:rotate-90" />
                    <PathText path={f.path} />
                    <span className="ms-auto shrink-0 text-meta text-faint">{sizeOf(f)}</span>
                  </summary>
                  {f.diff === null
                    ? <div className="border-t border-rule px-3 py-2 text-meta text-faint">{f.binary ? 'A binary file; only text is shown.' : 'Past the size limit for this view.'}</div>
                    : <DiffText text={f.truncated ? `${f.diff}\n… cut at the size limit` : f.diff} />}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
      {data?.hidden && <p className="text-meta text-faint">Some files are not shown.</p>}
      {data?.truncated && <p className="text-meta text-faint">The changes are larger than the limit; some files are missing or show no diff.</p>}
    </section>
  );
}
