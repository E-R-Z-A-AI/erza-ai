import { ChevronRight, MessagesSquare } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { isActiveSession, type ProjectListItem, type SessionsResponse } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { useFirstUseWords } from '../../shared/useFirstUseWords.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { settings } from '../../shared/settings.ts';
import { sessionLook } from '../../shared/status.ts';
import { Bidi, Details, HelpLink, StateText, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';
import { openItem, useInbox } from '../inbox/index.ts';
import { RunsPanel, useRuns } from '../what-runs/index.ts';

const DETAILS_KEY = 'acc-project-details';
const readOpen = () => { try { return localStorage.getItem(DETAILS_KEY) === '1'; } catch { return false; } };
const keepOpen = (on: boolean) => { try { localStorage.setItem(DETAILS_KEY, on ? '1' : '0'); } catch { /* this visit only */ } };

const LIVE = ['session-started', 'session-settled'] as const;

const ROW = 'flex w-full min-w-0 items-center gap-3 rounded-box px-3 py-2.5 text-start transition-colors hover:bg-bubble';

// A project's front page: say what to work on, then what runs and what waits. Everything about the folder itself is under Details.
export function ProjectHome({ project, start, details, onGo }: {
  project: ProjectListItem; start: ReactNode; details: ReactNode; onGo: (view: string, projectId?: string | null) => void;
}) {
  const { w, dir, language } = useFirstUseWords();
  const { data, reload } = useResource<SessionsResponse>(`/api/sessions?projectId=${encodeURIComponent(project.id)}`);
  const running = (data?.sessions ?? []).filter((s) => isActiveSession(s.status));
  const waiting = useInbox().items.filter((i) => i.projectId === project.id);
  const software = project.kind === 'software';
  const runs = useRuns(project.id);
  // What an agent may do here stays in sight while it is a question or a limit; the message box asks the question itself.
  const study = software && runs.data?.state === 'study';
  const [open, setOpen] = useState(readOpen);
  const live = running.length > 0;
  useLiveRefresh(LIVE, () => { void reload(); });
  useEffect(() => (live ? whileVisible(() => { void reload(); }, settings.sessionPollMs) : undefined), [live, reload]);

  return (
    <div className="space-y-8">
      <div className="mx-auto max-w-(--read-w) space-y-8">
      <div className="flex justify-end"><h1 className="sr-only">{project.name}</h1><HelpLink /></div>
      <div className="flex flex-col lg:pt-[5vh]">{start}</div>
      {waiting.length > 0 && (
        <section aria-labelledby="ph-waiting">
          <h2 id="ph-waiting" lang={language} dir={dir} className="px-3 text-note font-semibold text-warn">{w.needsYou} · {waiting.length}</h2>
          <ul className="mt-1">
            {waiting.map((i) => (
              <li key={i.id}><button type="button" className={ROW} onClick={() => openItem(i, onGo)}><Bidi className="min-w-0 flex-1 truncate text-body text-ink">{i.title}</Bidi><ChevronRight aria-hidden className="size-4 shrink-0 text-faint rtl:-scale-x-100" /></button></li>
            ))}
          </ul>
        </section>
      )}
      {live && (
        <section aria-labelledby="ph-running">
          <h2 id="ph-running" lang={language} dir={dir} className="px-3 text-note font-semibold text-muted">{w.running} · {running.length}</h2>
          <ul className="mt-1">
            {running.map((s) => (
              <li key={s.id}>
                <button type="button" className={ROW} onClick={() => { openSessionNext(project.id, s.id); onGo('sessions', project.id); }}>
                  <MessagesSquare aria-hidden className="size-4 shrink-0 text-faint" />
                  <Bidi className="min-w-0 flex-1 truncate text-body text-ink">{s.title}</Bidi>
                  <span className="shrink-0 text-meta"><StateText look={sessionLook(s.status, s.stop, s.unanswered)} /></span>
                  <span className="shrink-0 text-meta text-muted max-sm:hidden"><When at={s.updatedAt} /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {study && <RunsPanel projectId={project.id} />}
      </div>
      <Details label={w.details} open={open} onToggle={(on) => { if (on !== open) { setOpen(on); keepOpen(on); } }}>
        {open && <div data-project-details className="space-y-6">{details}{software && !study && <RunsPanel projectId={project.id} />}</div>}
      </Details>
    </div>
  );
}
