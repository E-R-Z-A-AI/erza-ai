import { ChevronDown, MessagesSquare, SquarePen } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { isActiveSession, isQuietStep, isRunningSession, isStoppedSession, isWaitingSession, type HealthResponse, type ProjectListItem, type SessionsResponse, type SessionSummary } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { chatAgentWaiting, clearOpenSession, isolateNext, openSessionNext, readDraft, readOpenSession } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { toast } from '../../shared/toast.tsx';
import { Bidi, Button, HelpLink, Notice, ProjectMark, SearchInput, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ConversationList } from './ConversationList.tsx';
import { MessageSearch } from '../session-search/index.ts';
import { groupConversations } from './listGroups.ts';
import { NewChat } from './NewChat.tsx';
import { keepPins, readPins } from './pins.ts';
import { PersonalSpace } from './RememberAction.tsx';
import { SessionDetail } from './SessionDetail.tsx';
import type { Starter } from './starters.ts';
import { useOpenOnLanding } from './useLandOnMessage.ts';
import { whileVisible } from '../../shared/visible.ts';

const NEW = 'new';

// One click to the conversations that want something: a decision, a watch, or a look at what went wrong.
const QUICK = {
  needs: { label: 'Needs me', empty: 'Nothing is waiting for you.', test: (s: SessionSummary) => isWaitingSession(s) },
  running: { label: 'Running', empty: 'No chat is running.', test: (s: SessionSummary) => isRunningSession(s) },
  stopped: { label: 'Stopped', empty: 'No chat stopped.', test: (s: SessionSummary) => Boolean(s.failure) || isStoppedSession(s.status) },
} as const;
type Quick = keyof typeof QUICK;

// title and ideas: how the personal space, which reuses this screen above the projects, names itself and starts a chat.
export function SessionsView({ project, projects, health, healthError, onChanged, onGo, onProject, title = 'Chats', ideas, above, link }: {
  project: ProjectListItem; projects: ProjectListItem[]; health: HealthResponse | null; healthError: string | null; onChanged: () => void; onGo?: (view: string) => void; onProject?: (id: string) => void;
  title?: string; ideas?: Starter[]; above?: ReactNode; link?: string;
}) {
  const { data, error, reload } = useResource<SessionsResponse>(`/api/sessions?projectId=${encodeURIComponent(project.id)}`);
  const sessions = data?.sessions ?? null;
  // Another screen may have asked for one session (Home's Continue); otherwise a prepared prompt opens a new chat.
  const [selected, setSelected] = useState<string | null>(() => (link || readOpenSession(project.id)) ?? (readDraft(project.id) || chatAgentWaiting() ? NEW : null));
  useEffect(() => clearOpenSession(project.id), [project.id]);
  useEffect(() => { if (link) setSelected(link); }, [link]);
  const [listOpen, setListOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<Quick | null>(null);
  const [withSteps, setWithSteps] = useState(false);
  const [pinned, setPinned] = useState(() => readPins(project.id));
  // Deleted conversations wait out the Undo before the bridge is told.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const providers = health?.providers ?? [];
  const names = new Map(providers.map((p) => [p.id, p.name]));
  const nameOf = (id: string) => names.get(id) ?? id;

  const anyActive = sessions?.some((s) => isActiveSession(s.status)) ?? false;
  useEffect(() => {
    if (!anyActive) return;
    return whileVisible(() => { void reload(); }, settings.sessionPollMs);
  }, [anyActive, reload]);

  const everyone = sessions?.filter((s) => !leaving.has(s.id)) ?? null;
  const steps = everyone?.filter(isQuietStep).length ?? 0;
  const stepsRunning = everyone?.filter((s) => isQuietStep(s) && isRunningSession(s)).length ?? 0;
  const kept = everyone && (withSteps ? everyone : everyone.filter((s) => !isQuietStep(s)));
  const current = (selected && !leaving.has(selected) ? selected : null) ?? kept?.[0]?.id ?? (kept ? NEW : null);
  const needle = query.trim().toLocaleLowerCase();
  const quick = only;
  const found = kept?.filter((s) => !needle || s.title.toLocaleLowerCase().includes(needle)) ?? null;
  const listed = found?.filter((s) => !quick || QUICK[quick].test(s)) ?? null;
  const groups = listed ? groupConversations(listed, pinned, new Date()) : [];
  const order = groups.flatMap((g) => g.sessions);
  const pin = (id: string, on: boolean) => setPinned((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); keepPins(project.id, next); return next; });
  const open = (id: string) => { setSelected(id); setListOpen(false); };
  useOpenOnLanding(project.id, open);
  // A separate copy asked for from another screen applies to the chat started here, not to one started on a later visit.
  useEffect(() => () => isolateNext(project.id, false), [project.id]);
  const refresh = () => { void reload(); onChanged(); };
  const hold = (id: string, on: boolean) => setLeaving((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  const remove = (id: string, title: string) => {
    hold(id, true);
    if (current === id) setSelected(kept?.find((s) => s.id !== id)?.id ?? NEW);
    toast({
      title: 'Chat deleted', detail: title, undo: () => { hold(id, false); setSelected(id); },
      commit: async () => { try { await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }); await reload(); } finally { hold(id, false); } },
    });
  };

  // Alt+N starts a new chat; Alt+Up and Alt+Down step through the conversations in the order shown.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); setSelected(NEW); return; }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' || !order.length) return;
      e.preventDefault();
      const at = order.findIndex((s) => s.id === current);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setSelected(order[Math.min(order.length - 1, Math.max(0, at === -1 ? 0 : at + step))].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [order, current]);

  // With nothing to list, the new chat has the whole width; the list column appears with the first conversation.
  const hasList = Boolean(kept?.length || steps || needle || error);
  return (
    <PersonalSpace value={project.personal === true}>
    <div className={cx('grid min-h-[calc(100dvh-var(--topbar-h)-var(--dock-b)-3rem)] grid-rows-[auto_1fr] gap-x-8 gap-y-3 lg:min-h-[calc(100dvh-4rem)]',
      hasList && 'xl:grid-cols-[var(--list-w)_minmax(0,1fr)] xl:grid-rows-1')}>
      <nav aria-label={project.personal ? 'Personal chats' : 'Chats in this project'} className={cx('min-w-0 space-y-3', hasList && 'xl:sticky xl:top-8 xl:max-h-[calc(100dvh-4rem)] xl:self-start xl:overflow-y-auto')}>
        <div className="flex min-h-8 items-center gap-2 px-1">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1"><h1 className="display text-title-lg font-light">{title}</h1><HelpLink /></div>
            {hasList && !project.personal && <ProjectMark id={project.id} name={<Bidi className="text-meta text-muted">{project.name}</Bidi>} className="min-w-0" />}
          </div>
          {hasList && (
            <>
              <Button tone="quiet" icon={MessagesSquare} aria-expanded={listOpen} aria-controls="conversation-list" onClick={() => setListOpen((o) => !o)} className="xl:hidden">
                {kept?.length ?? ''}<ChevronDown aria-hidden className={cx('size-3.5 transition-transform', listOpen && 'rotate-180')} />
                <span className="sr-only">chats</span>
              </Button>
              <Button tone={current === NEW ? 'default' : 'primary'} icon={SquarePen} onClick={() => open(NEW)} aria-pressed={current === NEW}>New chat</Button>
            </>
          )}
        </div>
        {above && <div className={cx(!hasList && 'mx-auto w-full max-w-(--read-w)')}>{above}</div>}
        {hasList && (
          <div id="conversation-list" className={cx('space-y-4', !listOpen && 'hidden xl:block')}>
            {error && <Notice tone="bad" title="Could not load chats">{error}</Notice>}
            {kept && (kept.length > settings.conversationSearchFrom || needle) && <div className="flex px-1"><SearchInput value={query} onChange={setQuery} placeholder="Find a chat" label="Find a chat" /></div>}
            {kept && (
              <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 px-1">
                {([null, ...(Object.keys(QUICK) as Quick[])] as (Quick | null)[]).map((k) => (
                  <button key={k ?? 'all'} type="button" aria-pressed={quick === k} onClick={() => setOnly(k)}
                    className={cx('inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-note font-medium transition-colors', quick === k ? 'bg-bubble-press text-ink' : 'bg-bubble text-muted hover:bg-bubble-hi hover:text-ink')}>
                    {k ? QUICK[k].label : 'All'}<span className="font-normal text-faint">{k ? found?.filter(QUICK[k].test).length : found?.length}</span>
                  </button>
                ))}
              </div>
            )}
            {everyone && steps > 0 && (
              <button type="button" role="switch" aria-checked={withSteps} onClick={() => setWithSteps((on) => !on)}
                className="flex items-center gap-2 px-2 text-note text-muted transition-colors hover:text-ink">
                <span aria-hidden className={cx('inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors', withSteps ? 'bg-bubble-press' : 'bg-bubble')}>
                  <span className={cx('size-3 rounded-full bg-ink transition-transform', withSteps ? 'translate-x-3' : 'opacity-40')} />
                </span>
                Workflow steps<span className="font-normal text-faint">{steps} {withSteps ? 'shown' : 'hidden'}</span>
              </button>
            )}
            {!withSteps && stepsRunning > 0 && (
              <button type="button" onClick={() => setWithSteps(true)} className="px-2 text-left text-note text-muted underline-offset-2 transition-colors hover:text-ink hover:underline">
                {stepsRunning} workflow step{stepsRunning === 1 ? '' : 's'} running
              </button>
            )}
            {quick && !needle && listed?.length === 0 && <p role="status" className="px-3 text-note text-muted">{QUICK[quick].empty}{!withSteps && steps > 0 ? ' Workflow steps are hidden; turn them on to include them.' : ''}</p>}
            {groups.length > 0 && <ConversationList groups={groups} current={current} pinned={pinned} nameOf={nameOf} onSelect={open} onPin={pin} />}
            {needle && listed?.length === 0 && <p role="status" className="px-3 text-note text-muted">No chat title has “{query.trim()}”.</p>}
            {needle && <MessageSearch query={query} projectId={project.id} />}
          </div>
        )}
      </nav>
      <div className="flex min-w-0 flex-col">
        {sessions === null && !error && <p role="status" className="m-auto text-body text-muted">Loading chats…</p>}
        {current === NEW && <NewChat project={project} projects={projects} ideas={ideas} health={health} healthError={healthError} onGo={onGo} onChanged={onChanged}
          onProject={onProject && ((id) => { openSessionNext(id, NEW); onProject(id); })} onStarted={(id) => { setSelected(id); refresh(); }} />}
        {current && current !== NEW && <SessionDetail key={current} id={current} providers={providers} approvalTimeoutMs={health?.limits.approvalTimeoutMs ?? null} handoffAt={health?.limits.handoffAt ?? null} handoffBlockCompact={health?.limits.handoffBlockCompact ?? false} onChanged={refresh} onOpen={(id) => { setSelected(id); refresh(); }} onGo={onGo} onDelete={remove} />}
      </div>
    </div>
    </PersonalSpace>
  );
}
