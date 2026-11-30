import { Check, CircleOff, FolderPlus } from 'lucide-react';
import { useState } from 'react';
import type { ProjectListItem } from '../../../contracts/api.ts';
import { requestAddProject } from '../features/projects/index.ts';
import { lineOf } from '../shared/projectLine.ts';
import { cx } from '../shared/ui.tsx';
import { parentName } from './projectChoice.ts';

interface Props { projects: ProjectListItem[]; current: string | null; onPick: (id: string | null) => void; close: () => void; noneLabel?: string; adding?: boolean }

export function ProjectSwitchList({ projects, current, onPick, close, noneLabel = 'No project', adding = true }: Props) {
  const [query, setQuery] = useState('');
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = projects.map((p) => ({ p, name: p.name, parent: parentName(p, projects) })).filter((o) => words.every((w) => `${o.name} ${o.parent ?? ''}`.toLocaleLowerCase().includes(w)));
  const pick = (id: string | null) => { close(); if (id !== current || !adding) onPick(id); };
  const row = 'flex w-full items-center gap-2 rounded-box px-2.5 py-1.5 text-start text-body hover:bg-raised focus-visible:bg-raised';
  return (
    <div className="w-72 max-w-full p-1">
      <input aria-label="Find a project" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a project…" dir="auto"
        onKeyDown={(e) => { if (e.key === 'Enter' && shown.length === 1) { e.preventDefault(); pick(shown[0].p.id); } }}
        className="bidi mb-1 h-9 w-full rounded-box border border-rule bg-transparent px-2.5 text-body outline-none placeholder:text-faint" />
      <ul aria-label="Projects" className="max-h-72 space-y-0.5 overflow-y-auto">
        {!query && (
          <li><button type="button" aria-checked={adding && current === null} role="menuitemradio" onClick={() => pick(null)} className={cx(row, 'text-muted')}>
            <CircleOff aria-hidden className="size-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate">{noneLabel}</span>{adding && current === null && <Check aria-hidden className="size-4 shrink-0 text-live" />}
          </button></li>
        )}
        {shown.map(({ p, name, parent }) => (
          <li key={p.id}><button type="button" aria-checked={p.id === current} role="menuitemradio" onClick={() => pick(p.id)} title={p.path} className={row}>
            <span aria-hidden data-project-line className="size-2.5 shrink-0 rounded-[3px]" style={{ background: lineOf(p.id) }} />
            <span className="min-w-0 flex-1 truncate">{name}{parent && <>{' '}<span className="ms-1.5 text-note text-muted">{parent}</span></>}</span>{p.id === current && <Check aria-hidden className="size-4 shrink-0 text-live" />}
          </button></li>
        ))}
        {!shown.length && <li className="px-2.5 py-1.5 text-note text-muted">Nothing matches “{query}”.</li>}
      </ul>
      {adding && <button type="button" onClick={() => { close(); requestAddProject(); }} className={cx(row, 'mt-1 border-t border-rule text-live')}><FolderPlus aria-hidden className="size-3.5 shrink-0" />Add project</button>}
    </div>
  );
}
