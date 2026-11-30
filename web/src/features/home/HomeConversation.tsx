import { isRunningSession, type HealthResponse, type HomeExtrasResponse, type HomeResponse, type LifecycleChecksResponse, type ProjectListItem, type SchedulesResponse } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { useFirstUseWords } from '../../shared/useFirstUseWords.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { AgentSetupNotice, useAgentsState } from '../agents/index.ts';
import { AskErza, ErzaMessage, useChatReady } from '../assistant/index.ts';
import { useInbox } from '../inbox/index.ts';
import { requestAddProject } from '../projects/index.ts';
import { SampleControl } from '../sample/index.ts';
import { buildChips } from './chips.ts';
import { BriefLine } from './BriefLine.tsx';
import { buildBrief } from './brief.ts';
import { DecisionList } from './DecisionList.tsx';
import { examples, homeMode } from './examples.ts';
import { greeting } from './stageState.ts';
import { NotifyControl } from './Notifier.tsx';
import { ProjectNotes } from './ProjectNotes.tsx';

// Approvals, schedules and kit checks wait in the Inbox; Home adds only what the Inbox does not list.
const IN_INBOX = new Set(['approval', 'schedule', 'doctor', 'verification']);
// The checks ERZA cannot work without; every other one is on Settings, This computer.
const STOPS_ERZA = new Set(['data-folder', 'data-format']);

export interface HomeConversationProps {
  data: HomeResponse; mcp: HomeExtrasResponse['mcp'] | null; schedules: SchedulesResponse | null;
  project: ProjectListItem | null; health: HealthResponse | null;
  onGo: (view: string, projectId?: string | null) => void; onChanged: () => Promise<void>;
  onAnswer: (text: string) => void; onSay: (text: string) => void; onAttend: (title: string | null) => void;
}

export function HomeConversation({ data, mcp, schedules, project, health, onGo, onChanged, onAnswer, onSay, onAttend }: HomeConversationProps) {
  const inbox = useInbox();
  const { w, language, dir } = useFirstUseWords();
  const checks = useResource<LifecycleChecksResponse>('/api/lifecycle/checks').data?.checks ?? [];
  const all = [...data.sessions.active, ...data.sessions.recent];
  // Lead with work that can be continued; a session that ended before it had an id cannot.
  const lead = data.sessions.active[0] ?? data.sessions.recent.find((s) => s.providerSessionId || s.status === 'completed') ?? all[0];
  const attention = data.attention.filter((a) => !IN_INBOX.has(a.area));
  const has = data.projects.length > 0;
  const needs = inbox.data ? inbox.waiting : null;
  const agents = useAgentsState(health);
  const chatReady = useChatReady();
  const { blocked, opening, canHandOff } = homeMode({ agents, chatReady, sessions: all.length });
  const broken = checks.filter((c) => c.state === 'fail' && STOPS_ERZA.has(c.id));
  const chips = all.length === 0 ? examples(w, (task) => requestAddProject(undefined, task))
    : buildChips({ schedules, mcp, lead, project, open: (s) => { openSessionNext(s.projectId, s.id); onGo('sessions', s.projectId); } });

  const waits = (
    <>
      <BriefLine facts={buildBrief(data, schedules, inbox.items)} onGo={onGo} />
      <DecisionList onGo={onGo} onSay={onSay} onAttend={onAttend} />
      <ProjectNotes attention={attention} onGo={onGo} />
    </>
  );
  const before = (
    <>
      {opening
        ? <div lang={language} dir={dir} className="space-y-1.5"><h2 className="display text-page leading-tight font-semibold text-balance text-ink">{w.ask}</h2><p className="m-0 text-body text-muted">{w.how}</p></div>
        : <ErzaMessage><p className="m-0">{greeting(data.sessions.active.filter(isRunningSession).length, needs)}</p></ErzaMessage>}
      {broken.map((c) => <Notice key={c.id} tone="bad" title={c.label} action={<Button onClick={() => { window.location.hash = '#/settings//computer'; }}>See every check</Button>}><span dir="auto">{c.detail}. {c.fix}</span></Notice>)}
      {blocked && <AgentSetupNotice onGo={onGo} />}
      {!opening && waits}
      {!opening && <div className="self-start"><NotifyControl waiting={!!needs} /></div>}
    </>
  );
  const after = opening ? <>{!has && <div lang={language} dir={dir}><SampleControl onChanged={onChanged} link={w.sample} /></div>}{waits}</> : undefined;

  return <AskErza hero className="min-w-0 flex-1" projectId={null} onGo={onGo} before={before} after={after} opening={opening} canHandOff={canHandOff} chips={chips} chipsLabel={w.examplesLabel} placeholder={w.askBox} dir={opening ? dir : undefined} onAnswer={onAnswer} />;
}
