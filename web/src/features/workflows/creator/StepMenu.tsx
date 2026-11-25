import { ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { NodeInfo, WorkflowPreset } from '../../../../../contracts/workflows.ts';
import { BrandMark } from '../../../shared/BrandMark.tsx';
import { Button, INPUT, Tabs, cx } from '../../../shared/ui.tsx';
import { buildEntries, groups, recentOf, search, services, type CreatorEntry } from './catalog.ts';
import { AppsView } from './AppsView.tsx';
import { HINT_ID, StepItem as Item } from './StepItem.tsx';
import { useChip } from './useChip.ts';
import { useRecent } from './useRecent.ts';

export interface StepMenuProps {
  infos: NodeInfo[];
  presets?: WorkflowPreset[];
  after: { node: string; port: string } | null;
  onPick: (entry: CreatorEntry) => void;
  onCancelAfter: () => void;
  onClose: () => void;
}

export function StepMenu({ infos, presets, after, onPick, onCancelAfter, onClose }: StepMenuProps) {
  const [query, setQuery] = useState('');
  const [hint, setHint] = useState<CreatorEntry | null>(null);
  const [folded, setFolded] = useState<string[]>([]);
  const [app, setApp] = useState<string | null>(null);
  const [recent, remember] = useRecent();
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);

  const all = useMemo(() => buildEntries(infos, presets), [infos, presets]);
  const found = useMemo(() => search(all, query), [all, query]);
  const searching = query.trim() !== '';
  const shown = useMemo(() => groups(found), [found]);
  const chips = useMemo(() => [{ value: 'all', label: 'All' }, ...groups(all).map((g) => ({ value: g.category.id, label: g.category.id === 'tools' ? 'Apps' : g.category.title }))], [all]);
  const [chip, setChip] = useChip(chips.map((c) => c.value));
  const pickChip = (id: string) => { setChip(id); setApp(null); };
  const lately = useMemo(() => recentOf(all, recent), [all, recent]);

  const pick = (e: CreatorEntry) => { remember(e.key); onPick(e); };
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-entry]') ?? [])];

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if ((document.activeElement as HTMLElement | null)?.getAttribute('role') === 'tab') {
      if (e.key === 'ArrowDown') { e.preventDefault(); list[0]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); field.current?.focus(); }
      return;
    }
    const down = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    const up = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    if (document.activeElement === field.current) {
      if (e.key === 'ArrowDown') { e.preventDefault(); list[0]?.focus(); }
      else if (e.key === 'Enter' && found[0]) { e.preventDefault(); pick(found[0]); }
      return;
    }
    if (down || up) { e.preventDefault(); if (up && at <= 0) field.current?.focus(); else list[Math.min(list.length - 1, Math.max(0, at + (down ? 1 : -1)))]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
  };

  const toggle = (id: string) => setFolded((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id]));

  return (
    <aside ref={root} aria-label="Steps" onKeyDown={keys}
      className="absolute inset-x-0 bottom-0 z-20 flex max-h-[75%] flex-col overflow-hidden rounded-t-panel border-t border-rule-strong bg-paper shadow-pop sm:inset-x-auto sm:start-3 sm:top-3 sm:bottom-16 sm:max-h-none sm:w-[24rem] sm:rounded-panel sm:border">
      <div className="flex items-center gap-2 p-2">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">Find a step</span>
          <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input ref={field} className={`${INPUT} ps-8`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a step" autoComplete="off" />
        </label>
        <Button tone="quiet" icon={X} aria-label="Close the steps menu" onClick={onClose} />
      </div>
      {after && (
        <p className="mx-2 mb-1 flex items-center gap-2 rounded-box bg-sunk px-2 py-1 text-note text-muted">
          <span className="min-w-0 flex-1 truncate">After {after.node}{after.port === 'next' ? '' : ` (${after.port})`}</span>
          <Button tone="quiet" icon={X} aria-label="Not after this step" onClick={onCancelAfter} />
        </p>
      )}
      {!searching && <div className="px-2 pb-1"><Tabs label="Step categories" value={chip} onChange={pickChip} tabs={chips} wrap /></div>}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
        {!searching && chip === 'all' && lately.length > 0 && (
          <section aria-label="Recent" data-group="recent">
            <h3 className="px-1.5 pb-0.5 text-label font-medium text-faint">Recent</h3>
            <div className="flex flex-wrap gap-1 px-0.5">
              {lately.map((e) => (
                <button key={e.key} type="button" data-entry data-recent={e.key} title={e.hint} aria-describedby={HINT_ID} onClick={() => pick(e)} onFocus={() => setHint(e)} onBlur={() => setHint(null)} onMouseEnter={() => setHint(e)} onMouseLeave={() => setHint(null)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-rule-strong px-2 text-note text-ink hover:bg-sunk">
                  <e.icon aria-hidden style={{ color: e.group.tint }} className="size-3.5" />{e.service ? `${e.service}: ${e.name}` : e.name}
                </button>
              ))}
            </div>
          </section>
        )}
        {found.length === 0 && <p className="px-1.5 py-2 text-body text-muted">No step matches “{query}”.</p>}
        {searching && found.length > 0 && (
          <section aria-label="Results" data-group="results">
            <div className="grid grid-cols-1 gap-x-1">{found.map((e) => <Item key={e.key} entry={e} onPick={pick} onHint={setHint} tag />)}</div>
          </section>
        )}
        {!searching && chip === 'tools' && <AppsView entries={shown.find((g) => g.category.id === 'tools')?.entries ?? []} app={app} onApp={setApp} onPick={pick} onHint={setHint} />}
        {!searching && chip !== 'tools' && shown.filter((g) => chip === 'all' || g.category.id === chip).map((g) => {
          const open = !folded.includes(g.category.id);
          const body = `step-group-${g.category.id}`;
          return (
            <section key={g.category.id} aria-label={g.category.title} data-group={g.category.id}>
              <h3 className="text-label font-medium text-faint">
                <button type="button" aria-expanded={open} aria-controls={body} onClick={() => toggle(g.category.id)}
                  className="flex h-7 w-full items-center gap-1.5 rounded-box px-1.5 text-start hover:bg-sunk disabled:hover:bg-transparent">
                  <ChevronDown aria-hidden className={cx('size-3.5 transition-transform', !open && '-rotate-90 rtl:rotate-90')} />
                  <span className="flex-1">{g.category.title}</span>
                  <span className="font-normal tabular-nums">{g.entries.length}</span>
                </button>
              </h3>
              {open && (
                <div id={body} className="space-y-1">
                  {services(g.entries).map((s) => (
                    <div key={s.service ?? 'plain'}>
                      {s.service && (
                        <h4 className="flex items-baseline gap-2 px-1.5 pt-1 text-label font-medium text-muted">
                          <BrandMark brand={s.entries[0]?.preset?.brand} name={s.service} className="size-4 self-center" />{s.service}{s.entries.some((e) => e.preset?.connect && !e.preset.connect.connected) && <span className="font-normal text-faint">not connected yet</span>}
                        </h4>
                      )}
                      <div className={cx('grid gap-x-1', s.service ? 'grid-cols-1' : 'grid-cols-2')}>
                        {s.entries.map((e) => <Item key={e.key} entry={e} onPick={pick} onHint={setHint} />)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p id={HINT_ID} className="h-[4.5rem] shrink-0 overflow-hidden border-t border-rule px-3 py-2 text-note text-muted">
        {hint ? <><span className="font-medium text-ink">{hint.service ? `${hint.service}: ${hint.name}` : hint.name}.</span> {hint.hint}</> : 'Arrow keys move, Enter adds the step.'}
      </p>
    </aside>
  );
}
