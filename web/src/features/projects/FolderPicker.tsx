import { ArrowUp, Check, Folder, FolderGit2, HardDrive, Home, X } from 'lucide-react';
import { useState } from 'react';
import type { FoldersResponse } from '../../../../contracts/api.ts';
import { Bidi, Button, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const PLACE = 'inline-flex h-7 items-center gap-1.5 rounded-cell border border-rule px-2 text-note text-muted transition-colors hover:border-rule-strong hover:text-ink disabled:opacity-40';

// Walks the machine's folders one level at a time; nothing is chosen until "Use this folder".
export function FolderPicker({ start, onPick, onClose }: { start: string; onPick: (path: string) => void; onClose: () => void }) {
  const [at, setAt] = useState(start.trim());
  const { data, error } = useResource<FoldersResponse>(`/api/folders${at ? `?path=${encodeURIComponent(at)}` : ''}`);

  return (
    <section aria-label="Browse folders" className="space-y-2 rounded-panel bg-sunk p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={PLACE} disabled={!data?.parent} onClick={() => data?.parent && setAt(data.parent)}><ArrowUp aria-hidden className="size-3.5" />Up</button>
        <button type="button" className={PLACE} onClick={() => setAt('')}><Home aria-hidden className="size-3.5" />Home</button>
        {data?.roots.map((root) => (
          <button key={root} type="button" className={cx(PLACE, 'font-mono')} aria-label={`Drive ${root}`} onClick={() => setAt(root)}><HardDrive aria-hidden className="size-3.5" />{root}</button>
        ))}
      </div>
      {error && <Notice tone="bad" title="Cannot open that folder">{error}</Notice>}
      {!data && !error && <div role="status" className="px-1 py-2 text-note text-faint">Reading…</div>}
      {data && (
        <>
          <div className="font-mono text-note break-all text-ink" aria-live="polite"><Bidi path>{data.path}</Bidi></div>
          <ul className="max-h-60 divide-y divide-rule overflow-y-auto rounded-box border border-rule bg-bubble">
            {data.folders.map((f) => (
              <li key={f.path}>
                <button type="button" onClick={() => setAt(f.path)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-start text-body transition-colors hover:bg-live-soft">
                  {f.git ? <FolderGit2 aria-hidden className="size-4 shrink-0 text-live" /> : <Folder aria-hidden className="size-4 shrink-0 text-faint" />}
                  <Bidi className="min-w-0 flex-1 truncate">{f.name}</Bidi>
                  {f.git && <span className="shrink-0 text-meta text-muted">git repository</span>}
                </button>
              </li>
            ))}
            {data.folders.length === 0 && <li className="px-2.5 py-2 text-note text-faint">No folders inside this one.</li>}
          </ul>
          {data.truncated && <p className="text-meta text-faint">Only the first {data.folders.length} folders are listed. Type the path to reach the rest.</p>}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button tone="quiet" icon={X} onClick={onClose}>Close</Button>
        <Button icon={Check} disabled={!data} onClick={() => data && onPick(data.path)}>Use this folder</Button>
      </div>
    </section>
  );
}
