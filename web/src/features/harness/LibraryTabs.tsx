import { BookOpen, FileText } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { HarnessDoc, HarnessWorkspace } from '../../../../contracts/api.ts';
import { Bay, Bidi, Field, Notice, SearchInput, StateCell, Strip, When } from '../../shared/ui.tsx';
import { column } from './looks.ts';
import { emptyOnly, RecordPanel, Split, type Desk } from './parts.tsx';

const CHAPTER = { label: 'Chapter', tone: 'neutral' as const, icon: BookOpen };
const DOC = { label: 'Document', tone: 'neutral' as const, icon: FileText };

export function LessonsTab({ ws, desk, selected, onSelect }: { ws: HarnessWorkspace; desk: Desk; selected: string | null; onSelect: (path: string | null) => void }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ws.lessons.filter((l) => !q || [l.title, column(l.listed, 'Teaches'), l.summary, ...l.headings].join(' ').toLowerCase().includes(q));
  }, [ws.lessons, query]);
  const open = ws.lessons.find((l) => l.path === selected) ?? null;
  return (
    <Split
      list={(
        <>
          {ws.lessons.length > 0 && <SearchInput value={query} onChange={setQuery} placeholder="Search lessons: title, what it teaches, its sections" label="Search lessons" />}
          <Bay title={query ? 'Matching' : 'Chapters'} count={query ? shown.length : emptyOnly(shown.length)} empty={ws.lessons.length ? 'No lesson matches.' : 'No lesson chapter yet. One chapter per technology or pattern, read once when it is new to you.'}>
            {shown.map((l) => (
              <Strip key={l.path} selected={l.path === selected} onSelect={() => onSelect(l.path === selected ? null : l.path)} label={l.title} state={<StateCell look={CHAPTER} size="sm" />}>
                <div className="min-w-0 flex-1 px-3 py-1.5">
                  <Bidi className="block text-item break-words">{l.title}</Bidi>
                  <Bidi className="line-clamp-2 text-note break-words text-muted">{column(l.listed, 'Teaches') || l.summary || 'No summary written.'}</Bidi>
                </div>
              </Strip>
            ))}
          </Bay>
        </>
      )}
      detail={open && <RecordPanel label="Lesson" path={open.path} title={open.title} projectId={desk.projectId} onClose={() => onSelect(null)} />}
    />
  );
}

const DOC_COLUMNS = [{ label: 'Document', className: 'flex-1' }, { label: 'Changed', className: 'sm:w-32' }];

export function MoreTab({ ws, desk, selected, onSelect }: { ws: HarnessWorkspace; desk: Desk; selected: string | null; onSelect: (path: string | null) => void }) {
  const filled = ws.shelves.filter((s) => s.docs.length > 0);
  const empty = ws.shelves.filter((s) => s.docs.length === 0).map((s) => s.folder);
  const open = ws.shelves.flatMap((s) => s.docs).find((d) => d.path === selected) ?? null;
  const row = (d: HarnessDoc) => (
    <Strip key={d.path} selected={d.path === selected} onSelect={() => onSelect(d.path === selected ? null : d.path)} label={d.title} state={<StateCell look={DOC} size="sm" />}>
      <div className="min-w-0 flex-1 px-3 py-1.5">
        <Bidi className="block text-item break-words">{d.title}</Bidi>
        <div className="truncate font-mono text-meta text-faint">{d.path}</div>
      </div>
      {!open && <Field label="Changed" className="sm:w-32"><When at={d.modified} /></Field>}
    </Strip>
  );
  return (
    <Split
      list={(
        <>
          {filled.map((s) => <Bay key={s.folder} title={s.folder[0].toUpperCase() + s.folder.slice(1)} count={s.docs.length} columns={open ? undefined : DOC_COLUMNS}>{s.docs.map(row)}</Bay>)}
          {empty.length > 0 && <Notice tone="neutral" title={filled.length ? 'Nothing written yet in' : 'Nothing written yet in any of these folders'}><span className="font-mono text-note">{empty.map((f) => `.agents/${f}/`).join('  ')}</span></Notice>}
        </>
      )}
      detail={open && <RecordPanel label="Document" path={open.path} title={open.title} projectId={desk.projectId} onClose={() => onSelect(null)} />}
    />
  );
}
