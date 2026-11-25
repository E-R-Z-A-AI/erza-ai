import { ChevronRight, Folder } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Artifact } from '../../../../contracts/api.ts';
import { FILE_KINDS, type FileKindId, kindOf } from '../../shared/fileKind.ts';
import { bytes } from '../../shared/format.ts';
import { lookOf, ORIGIN } from '../../shared/status.ts';
import { Bidi, StateText, When, cx } from '../../shared/ui.tsx';
import { dirOf, groupArtifacts, nameOf, type GroupBy } from './grouping.ts';
import { moveFocus } from './rows.ts';

function GroupTitle({ by, groupKey }: { by: GroupBy; groupKey: string }) {
  if (by === 'origin') return <StateText look={lookOf(ORIGIN, groupKey)} />;
  if (by === 'kind') {
    const kind = FILE_KINDS[groupKey as FileKindId] ?? FILE_KINDS.other;
    return <span className="inline-flex items-center gap-1.5"><kind.icon aria-hidden className="size-4 text-muted" />{kind.label}</span>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Folder aria-hidden className="size-4 shrink-0 text-muted" />
      {groupKey ? <span dir="auto" className="bidi truncate font-mono text-note">{groupKey}/</span> : 'Top folder'}
    </span>
  );
}

function Row({ artifact: a, selected, showOrigin, onOpen }: { artifact: Artifact; selected: boolean; showOrigin: boolean; onOpen: () => void }) {
  const kind = kindOf(a.type);
  const dir = dirOf(a.path);
  return (
    <li className="relative">
      {selected && <span aria-hidden className="absolute inset-y-1.5 start-0 w-px bg-live" />}
      <button type="button" data-file-row onClick={onOpen} aria-label={a.path} aria-current={selected || undefined}
        className={cx('grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2 text-start transition-colors sm:grid-cols-[auto_minmax(0,1fr)_auto] @4xl:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]',
          'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live', selected ? 'bg-live-soft' : 'hover:bg-raised')}>
        <kind.icon aria-hidden className="size-4 text-faint" />
        <span className="min-w-0">
          <Bidi className="block truncate text-body font-medium text-ink">{nameOf(a.path)}</Bidi>
          <span dir="auto" className="bidi block truncate font-mono text-meta text-faint @4xl:hidden" title={a.path}>{dir || 'top folder'}</span>
        </span>
        <span dir="auto" className="bidi hidden truncate font-mono text-meta text-faint @4xl:block" title={a.path}>{dir || 'top folder'}</span>
        <span className="col-start-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-meta text-muted tabular-nums sm:col-start-3 sm:justify-end @4xl:col-start-4">
          {showOrigin && <span className="@4xl:w-52"><StateText look={lookOf(ORIGIN, a.origin.kind)} /></span>}
          <span className="sm:w-16 sm:text-end">{bytes(a.bytes)}</span>
          <When at={a.modifiedAt} className="sm:w-24 sm:text-end" />
        </span>
      </button>
    </li>
  );
}

export function ArtifactList({ artifacts, groupBy, selected, onOpen, footer }: { artifacts: Artifact[]; groupBy: GroupBy; selected: string | null; onOpen: (a: Artifact) => void; footer?: ReactNode }) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setClosed((c) => { const next = new Set(c); if (!next.delete(key)) next.add(key); return next; });
  const groups = groupArtifacts(artifacts, groupBy);
  return (
    <div className="space-y-4" onKeyDown={moveFocus}>
      {groups.map((g) => {
        const open = !closed.has(g.key);
        const rows = (
          <ul className="@container divide-y divide-rule overflow-hidden surface rounded-panel">
            {g.artifacts.map((a) => <Row key={a.path} artifact={a} selected={selected === a.path} showOrigin={groupBy !== 'origin'} onOpen={() => onOpen(a)} />)}
          </ul>
        );
        if (groupBy === 'none') return <div key="all">{rows}</div>;
        return (
          <section key={`${groupBy}:${g.key}`} className="space-y-2">
            <h3 className="text-note font-semibold text-ink">
              <button type="button" onClick={() => toggle(g.key)} aria-expanded={open}
                className="flex max-w-full items-center gap-2 rounded-cell min-h-6 py-0.5 text-start hover:text-ink focus-visible:outline-2 focus-visible:outline-live">
                <ChevronRight aria-hidden className={cx('size-3.5 shrink-0 text-faint transition-transform rtl:-scale-x-100', open && 'rotate-90')} />
                <GroupTitle by={groupBy} groupKey={g.key} />
                <span className="font-normal text-faint tabular-nums">{g.artifacts.length}</span>
              </button>
            </h3>
            {open && rows}
          </section>
        );
      })}
      {footer}
    </div>
  );
}
