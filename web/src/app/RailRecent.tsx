import { Plus } from 'lucide-react';
import { useEffect } from 'react';
import { isActiveSession, isWaitingSession, type ProjectListItem, type SessionSummary, type SessionsResponse } from '../../../contracts/api.ts';
import { openSessionNext } from '../shared/draft.ts';
import { personalSpaceId } from '../shared/personalSpace.ts';
import { settings } from '../shared/settings.ts';
import { sessionLook } from '../shared/status.ts';
import { Bidi, cx, Popover } from '../shared/ui.tsx';
import { ProjectSwitchList } from './ProjectSwitchList.tsx';
import { useResource } from '../shared/useResource.ts';
import { whileVisible } from '../shared/visible.ts';

type Go = (view: string, projectId?: string | null) => void;

// A state is told by shape as well as colour: a ring while it works, a filled dot when it waits for you or failed.
function Dot({ s }: { s: SessionSummary }) {
  const tone = isWaitingSession(s) || s.unanswered ? 'bg-warn' : s.failure || s.status === 'failed' ? 'bg-bad' : isActiveSession(s.status) ? 'pulse-line bg-live' : 'bg-rail-muted/50';
  return <span aria-hidden className={cx('size-2 shrink-0 rounded-full', tone, isActiveSession(s.status) && !s.pendingApprovals && 'ring-2 ring-live/30')} />;
}

const stateWord = (s: SessionSummary) => (isWaitingSession(s) ? 'waiting for you' : s.failure || s.status === 'failed' ? 'failed' : isActiveSession(s.status) ? 'running' : sessionLook(s.status, s.stop, s.unanswered).label.toLowerCase());

const ASK_PROJECT = 'rail-new-session-project';

// The way back to what was being done: the newest conversations across projects, and a new one in the open project.
// With no project chosen, it asks which project the session belongs to.
export function RailNew({ project, projects, compact, onGo }: { project: ProjectListItem | null; projects: ProjectListItem[]; compact: boolean; onGo: Go }) {
  const start = (id: string) => { openSessionNext(id, 'new'); onGo('sessions', id); };
  // No project is needed to talk: without one the chat lives in the personal space.
  const startPersonal = () => { const id = personalSpaceId(); if (id) openSessionNext(id, 'new'); onGo('personal'); };
  const where = project ? `New chat in ${project.name}` : 'New chat: with or without a project';
  const look = cx('flex h-9 w-full items-center gap-2 rounded-box bg-rail-raised text-body font-medium text-rail-ink transition-colors hover:bg-rail-hover', compact ? 'justify-center' : 'px-3');
  const face = <><Plus aria-hidden className="size-4 shrink-0" />{!compact && <span className="truncate">New chat</span>}</>;
  if (project) return <button type="button" onClick={() => start(project.id)} title={compact ? where : undefined} aria-label={compact ? where : undefined} className={look}>{face}</button>;
  if (projects.length === 0) return <button type="button" onClick={startPersonal} title={compact ? 'New chat' : undefined} aria-label={compact ? 'New chat' : undefined} className={look}>{face}</button>;
  return (
    <>
      <button type="button" popoverTarget={ASK_PROJECT} aria-haspopup="dialog" title={where} aria-label={where} className={look}>{face}</button>
      <Popover lazy id={ASK_PROJECT} label="Which project is the new chat for?">{(close) => <ProjectSwitchList projects={projects} current={null} noneLabel="Without a project" adding={false} onPick={(id) => (id ? start(id) : startPersonal())} close={close} />}</Popover>
    </>
  );
}

// Only what is live: running or waiting for you. History lives on Sessions, so the rail never repeats it nor grows with it.
export function RailRecent({ view, compact = false, onGo }: { view: string; compact?: boolean; onGo: Go }) {
  const { data, reload } = useResource<SessionsResponse>('/api/sessions');
  const now = (data?.sessions ?? []).filter((s) => s.pendingApprovals > 0 || isActiveSession(s.status))
    .sort((a, b) => b.pendingApprovals - a.pendingApprovals || b.updatedAt.localeCompare(a.updatedAt));
  useEffect(() => { void reload(); }, [view, reload]);
  const hidden = view === 'sessions';
  useEffect(() => {
    if (!now.length || hidden) return;
    return whileVisible(() => { void reload(); }, settings.homePollMs);
  }, [now.length, hidden, reload]);
  if (!now.length || view === 'sessions') return null;
  const shown = now.slice(0, settings.railRecentSessions);
  const more = now.length - shown.length;
  const open = (s: SessionSummary) => { openSessionNext(s.projectId, s.id); onGo('sessions', s.projectId); };
  if (compact) return (
    <section aria-label={`Now: ${now.length} live`}>
      <hr className="mx-2 my-2 border-rail-rule" />
      <ul className="space-y-0.5">
        {shown.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => open(s)} aria-label={`${s.title}, ${stateWord(s)}, in ${s.projectName}`} title={`${s.title} · ${s.projectName} · ${stateWord(s)}`}
              className="relative flex h-9 w-full items-center justify-center rounded-box hover:bg-rail-hover">
              <Dot s={s} />
              {s.pendingApprovals > 0 && <span aria-hidden className="absolute end-2 top-1 text-label font-semibold text-warn">{s.pendingApprovals}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <section aria-labelledby="rail-now">
      <h2 id="rail-now" className="flex h-6 items-center px-2.5 pt-3 text-label text-faint">Now · {now.length}</h2>
      <ul className="space-y-0.5">
        {shown.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => open(s)}
              aria-label={`${s.title}, ${stateWord(s)}, in ${s.projectName}`} title={s.title}
              className="flex w-full items-center gap-2.5 rounded-box px-2.5 py-1.5 text-start text-rail-muted transition-colors hover:bg-rail-hover hover:text-rail-ink">
              <Dot s={s} />
              <span className="min-w-0 flex-1">
                <Bidi className="block truncate text-body text-rail-ink">{s.title}</Bidi>
                <span className="block truncate text-label">{s.projectName} · {stateWord(s)}</span>
              </span>
              {s.pendingApprovals > 0 && <span className="shrink-0 text-label font-semibold text-warn">{s.pendingApprovals}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button type="button" onClick={() => onGo('chats')} className="flex h-7 w-full items-center px-2.5 text-label text-rail-muted hover:text-rail-ink">
          {more} more on Chats
        </button>
      )}
    </section>
  );
}
