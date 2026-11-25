import { Search, X } from 'lucide-react';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import type { KnowledgeMapFind } from '../../../../../contracts/api.ts';
import { kindOf } from '../../../shared/fileKind.ts';
import { plural } from '../../../shared/format.ts';
import { settings } from '../../../shared/settings.ts';
import { INPUT, PathText, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { colourOf } from './look.ts';

// Finds files by name or path; the matches light up on the picture, and choosing one goes to it.
export function MapSearch({ projectId, onPick, onMatches, label = 'Find a file or folder on the map', placeholder = 'Find a file or folder by name or path', lit = true }: {
  projectId: string; onPick: (path: string) => void; onMatches: (paths: string[] | null) => void; label?: string; placeholder?: string; lit?: boolean;
}) {
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [active, setActive] = useState(0);
  const id = useId();
  const { data, error } = useResource<KnowledgeMapFind>(asked ? `/api/projects/${projectId}/knowledge/map/find?q=${encodeURIComponent(asked)}` : null);
  const answer = data && data.query === asked ? data : null;

  useEffect(() => {
    const timer = setTimeout(() => { setAsked(text.trim()); setActive(0); }, settings.mapFindDelayMs);
    return () => clearTimeout(timer);
  }, [text]);
  useEffect(() => onMatches(asked && answer ? answer.matches.map((m) => m.path) : null), [answer, asked]);

  const matches = answer?.matches ?? [];
  const pick = (path: string) => { onPick(path); setText(''); setAsked(''); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setActive((a) => (a + 1) % matches.length); }
    else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setActive((a) => (a - 1 + matches.length) % matches.length); }
    else if (e.key === 'Enter' && matches[active]) { e.preventDefault(); pick(matches[active].path); }
    else if (e.key === 'Escape' && text) { e.stopPropagation(); setText(''); setAsked(''); }
  };

  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <label className="relative block">
        <span className="sr-only">{label}</span>
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} placeholder={placeholder} dir="auto"
          role="combobox" aria-expanded={matches.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={matches[active] ? `${id}-${active}` : undefined} className={cx('bidi ps-9 pe-9', INPUT)} />
        {text && <button type="button" aria-label="Clear the search" onClick={() => { setText(''); setAsked(''); }} className="absolute end-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-cell text-faint hover:text-ink"><X aria-hidden className="size-4" /></button>}
      </label>
      {asked && (
        <p role="status" className="text-meta text-muted">
          {error ? `Could not search: ${error}` : !answer ? 'Looking…'
            : answer.total === 0 ? 'No file has that in its name or path.'
              : `${plural(answer.total, 'file')} match${answer.total === 1 ? 'es' : ''}${answer.total > matches.length ? `; the first ${matches.length} are listed${lit ? ' and lit up on the picture' : ''}` : lit ? ', lit up on the picture' : ''}. Choose one${lit ? ' to go to it' : ''}.`}
        </p>
      )}
      <ul id={`${id}-list`} role="listbox" aria-label="Files found" hidden={!matches.length} className="max-h-64 overflow-auto rounded-box border border-rule bg-paper py-1">
        {matches.map((m, i) => {
          const Icon = kindOf(m.type).icon;
          return (
            <li key={m.path} id={`${id}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(m.path); }} onMouseEnter={() => setActive(i)}
              className={cx('flex cursor-pointer items-center gap-2 px-3 py-1.5', i === active && 'bg-live-soft')}>
              <Icon aria-hidden className="size-3.5 shrink-0" style={{ color: colourOf(m.type) }} />
              <PathText path={m.path} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
