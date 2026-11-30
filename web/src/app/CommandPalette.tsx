import { Bot, KanbanSquare, MessageSquare, Search, Users, type LucideIcon } from 'lucide-react';
import { distinctTail } from '../shared/distinct.ts';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { isQuietStep, type GuidePagesResponse, type HealthResponse, type MemoryResponse, type ProjectListItem, type SessionsResponse, type SkillsResponse } from '../../../contracts/api.ts';
import { useAgentsState } from '../features/agents/index.ts';
import { AskErza } from '../features/assistant/index.ts';
import { openItem, useInbox } from '../features/inbox/index.ts';
import { openMessage, speaker, useMessageSearch } from '../features/session-search/index.ts';
import { onVoiceOpen } from '../features/voice/index.ts';
import { api } from '../shared/api.ts';
import { focusNext, openSessionNext } from '../shared/draft.ts';
import { when } from '../shared/format.ts';
import { Marked } from '../shared/Marked.tsx';
import { settings } from '../shared/settings.ts';
import { Bidi, cx } from '../shared/ui.tsx';
import { useResource } from '../shared/useResource.ts';
import { PALETTE_EVENT } from './keys.ts';
import { NAV_GROUPS, PROJECT_VIEW, serves, switchedOn, VIEWS } from './views.tsx';

// keep: the palette stays open, as for a question handed to the assistant. node: shown in place of label.
interface Entry { key: string; label: string; hint: string; run: () => void; keep?: boolean; node?: ReactNode; icon?: LucideIcon }

const WORK_PAGES: [string, string][] = [['Today', 'today'], ['Plan', 'plan'], ['Rounds', 'rounds'], ['Big jobs', 'jobs'], ['Reports', 'reports']];

interface Props {
  projects: ProjectListItem[] | null;
  project: ProjectListItem | null;
  health: HealthResponse | null;
  onGo: (view: string, projectId?: string | null) => void;
}

export function CommandPalette({ projects, project, health, onGo }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [asking, setAsking] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const openRef = useRef(false);
  openRef.current = open;
  const id = useId();
  // What else can be found loads when the palette first opens, and is kept for the next time.
  const conversations = useResource<SessionsResponse>(open ? '/api/sessions' : null).data?.sessions ?? [];
  const memories = useResource<MemoryResponse>(open ? '/api/memory' : null).data?.entries ?? [];
  const guide = useResource<GuidePagesResponse>(open ? '/api/guide' : null).data?.pages ?? [];
  const agents = useAgentsState(health);
  const waiting = useInbox().items;
  const [skills, setSkills] = useState<SkillsResponse['skills']>([]);
  const needle = query.trim().toLowerCase();
  const said = useMessageSearch(open ? needle : '', { limit: settings.paletteResultsPerKind }).data?.hits ?? [];
  useEffect(() => {
    if (!open || !needle) { setSkills([]); return; }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      api<SkillsResponse>(`/api/skills?q=${encodeURIComponent(needle)}&limit=${settings.paletteResultsPerKind}`, { signal: abort.signal }).then((r) => setSkills(r.skills), () => setSkills([]));
    }, settings.searchDebounceMs);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [open, needle]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((was) => { if (!was) { opener.current = document.activeElement; setQuery(''); setActive(0); setAsking(null); } return !was; });
      }
    };
    const onAsk = () => { opener.current = document.activeElement; setQuery(''); setActive(0); setAsking(null); setOpen(true); };
    const offVoice = onVoiceOpen(() => { if (!openRef.current) opener.current = document.activeElement; setQuery(''); setActive(0); setAsking(''); setOpen(true); });
    window.addEventListener('keydown', onKey);
    window.addEventListener(PALETTE_EVENT, onAsk);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener(PALETTE_EVENT, onAsk); offVoice(); };
  }, []);

  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  const entries = useMemo<Entry[]>(() => {
    const views = VIEWS.filter((v) => (!v.needsProject || project) && serves(v, project) && switchedOn(v, health))
      .map((v) => ({ key: `view:${v.id}`, label: v.label, hint: v.needsProject && project ? project.name : NAV_GROUPS.find((g) => !v.needsProject && g.id === v.group)?.label ?? 'Screen', icon: v.icon, run: () => onGo(v.id) }));
    const pages: Entry[] = project && serves(VIEWS.find((v) => v.id === 'work')!, project)
      ? WORK_PAGES.map(([label, path]) => ({ key: `work:${path}`, label, hint: `${project.name}, work`, icon: KanbanSquare, run: () => { window.location.hash = `#/work/${encodeURIComponent(project.id)}/${path}`; } })) : [];
    const actions: Entry[] = [
      { key: 'action:ask', label: 'Ask ERZA something', hint: 'Action', icon: MessageSquare, run: () => setAsking(''), keep: true },
      { key: 'action:agent', label: 'Add an agent', hint: 'Action', icon: Bot, run: () => onGo('models') },
      { key: 'action:persona', label: 'Create a persona', hint: 'Action', icon: Users, run: () => onGo('personas') },
    ];
    const jumps = (projects ?? []).map((p) => ({ key: `project:${p.id}`, label: p.name, hint: 'Project', run: () => onGo(PROJECT_VIEW, p.id) }));
    const words = needle.split(/\s+/).filter(Boolean);
    const matches = (text: string) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    const first = (list: Entry[]) => list.filter((e) => matches(e.label)).slice(0, settings.paletteResultsPerKind);
    const titles = conversations.map((c) => c.title);
    const projectName = (pid: string) => projects?.find((p) => p.id === pid)?.name ?? '';
    // What is waiting and what ran lately come before the screens, typed or not: they are why the palette was opened.
    const lately: Entry[] = [
      ...first(waiting.map((i) => ({ key: `inbox:${i.id}`, label: i.title, hint: `Waiting${i.projectName ? ` · ${i.projectName}` : ''}`, run: () => openItem(i, onGo) }))),
      ...first(conversations.filter((c) => !isQuietStep(c)).map((c) => ({ key: `session:${c.id}`, label: c.title, node: <Bidi>{distinctTail(c.title, titles, settings.distinctTitleFrom)}</Bidi>, hint: `Chat · ${projectName(c.projectId) || c.projectName} · ${when(c.updatedAt)}`, run: () => { openSessionNext(c.projectId, c.id); onGo('sessions', c.projectId); } }))),
    ];
    const found: Entry[] = needle ? [
      ...said.map((m) => ({ key: `message:${m.sessionId}:${m.seq}`, label: m.snippet, hint: `${speaker(m.who)} · ${when(m.at)}`, run: () => openMessage(m), node: <><span className="text-faint">{m.title} · {m.projectName}: </span><Marked text={m.snippet} marks={m.marks} /></> })),
      ...first(memories.map((m) => ({ key: `memory:${m.id}`, label: m.text.split(/\r?\n/)[0], hint: 'Memory', run: () => { focusNext('memory', m.id); onGo('memory'); } }))),
      ...skills.map((k) => ({ key: `skill:${k.id}`, label: k.name, hint: 'Skill', run: () => { focusNext('skills', k.id); onGo('skills'); } })),
      ...first(guide.map((g) => ({ key: `guide:${g.slug}`, label: g.title, hint: 'Guide', run: () => { window.location.hash = `/guide/${g.slug}`; } }))),
    ] : [];
    const all: Entry[] = needle ? [{ key: 'search-all', label: `See all results for “${query.trim()}”`, hint: 'Search', run: () => { focusNext('search', query.trim()); onGo('search'); } }] : [];
    const ask: Entry[] = needle ? [{ key: 'ask', label: `Ask ERZA: ${query.trim()}`, hint: 'Assistant', run: () => setAsking(query.trim()), keep: true }] : [];
    return [...lately, ...[...actions, ...views, ...pages, ...jumps].filter((e) => !needle || matches(e.label)), ...found, ...all, ...ask];
  }, [projects, project, health, query, needle, onGo, conversations, said, memories, guide, skills, waiting]);

  const close = () => {
    setOpen(false);
    if (opener.current instanceof HTMLElement) opener.current.focus();
  };
  const choose = (entry: Entry | undefined) => { if (!entry) return; if (!entry.keep) close(); entry.run(); };
  const at = entries.length ? Math.min(active, entries.length - 1) : -1;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (asking !== null) return;
    else if (e.key === 'Tab') e.preventDefault();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(entries.length ? (at + 1) % entries.length : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(entries.length ? (at - 1 + entries.length) % entries.length : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(entries[at]); }
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center px-4 pt-[15vh]">
      <div aria-hidden className="fade-in absolute inset-0 bg-black/55" onClick={close} />
      <div role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown} className="surface relative w-full max-w-[560px] overflow-hidden rounded-[18px] shadow-pop">
        {asking !== null ? <AskErza className="p-3" voice initial={asking} projectId={project?.id ?? null} canHandOff={agents === 'ready' || agents === 'unchecked'} onGo={onGo} onDone={close} /> : <>
        <div className="flex items-center gap-3 border-b border-rule px-5">
          <Search aria-hidden className="size-[19px] shrink-0 text-muted" strokeWidth={1.6} />
          <input
            ref={input} type="text" role="combobox" aria-expanded aria-controls={`${id}-list`} aria-autocomplete="list"
            aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} aria-label="Search ERZA" placeholder="Search or jump to…"
            value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            className="h-14 w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-faint"
          />
        </div>
        <ul id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[52vh] overflow-y-auto p-2">
          {entries.map((e, i) => (
            <li
              key={e.key} id={`${id}-${i}`} role="option" aria-selected={i === at}
              ref={(el) => { if (el && i === at) el.scrollIntoView({ block: 'nearest' }); }}
              onMouseMove={() => setActive(i)} onClick={() => choose(e)}
              className={cx('flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2 text-item', i === at ? 'bg-bubble-hi text-ink' : 'text-muted')}
            >
              {e.icon && <e.icon aria-hidden strokeWidth={1.6} className="size-[19px] shrink-0" />}<span className="min-w-0 flex-1 truncate">{e.node ?? <Bidi line>{e.label}</Bidi>}</span><span className="max-w-[40%] min-w-0 shrink truncate text-meta text-faint">{e.hint}</span>
            </li>
          ))}
          {entries.length === 0 && <li role="presentation" className="px-2.5 py-2 text-item text-muted">Nothing matches.</li>}
        </ul>
        </>}
      </div>
    </div>
  );
}
