import { isRunningSession, type HealthResponse, type HomeExtrasResponse, type HomeResponse, type ProjectListItem, type SchedulesResponse } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { Notice } from '../../shared/ui.tsx';
import { AgentSetupNotice, missingRuntimes, useNoAgentReady } from '../agents/index.ts';
import { AskErza, ErzaMessage } from '../assistant/index.ts';
import { useInbox } from '../inbox/index.ts';
import { buildChips } from './chips.ts';
import { GettingStarted } from './GettingStarted.tsx';
import { BriefLine } from './BriefLine.tsx';
import { buildBrief } from './brief.ts';
import { DecisionList } from './DecisionList.tsx';
import { greeting } from './stageState.ts';
import { NotifyControl } from './Notifier.tsx';
import { ProjectNotes } from './ProjectNotes.tsx';
import { StartWithProject } from './StartWithProject.tsx';
import { SampleControl } from '../sample/index.ts';

// Approvals, schedules and kit checks wait in the Inbox; Home adds only what the Inbox does not list.
const IN_INBOX = new Set(['approval', 'schedule', 'doctor', 'verification']);

export interface HomeConversationProps {
  data: HomeResponse; mcp: HomeExtrasResponse['mcp'] | null; schedules: SchedulesResponse | null;
  project: ProjectListItem | null; projects: ProjectListItem[] | null; health: HealthResponse | null; guide: boolean;
  onGo: (view: string, projectId?: string | null) => void; onChanged: () => Promise<void>;
  onAnswer: (text: string) => void; onSay: (text: string) => void; onAttend: (title: string | null) => void;
}

export function HomeConversation({ data, mcp, schedules, project, projects, health, guide, onGo, onChanged, onAnswer, onSay, onAttend }: HomeConversationProps) {
  const inbox = useInbox();
  const all = [...data.sessions.active, ...data.sessions.recent];
  // Lead with work that can be continued; a session that ended before it had an id cannot.
  const lead = data.sessions.active[0] ?? data.sessions.recent.find((s) => s.providerSessionId || s.status === 'completed') ?? all[0];
  const attention = data.attention.filter((a) => !IN_INBOX.has(a.area));
  const missing = missingRuntimes(health);
  const none = useNoAgentReady(health);
  const has = data.projects.length > 0;
  const needs = inbox.data ? inbox.waiting : null;
  const chips = has ? buildChips({ schedules, mcp, lead, project, open: (s) => { openSessionNext(s.projectId, s.id); onGo('sessions', s.projectId); } }) : [];

  const before = (
    <>
      <ErzaMessage><p className="m-0">{greeting(data.sessions.active.filter(isRunningSession).length, needs)}</p></ErzaMessage>
      {health && none && <AgentSetupNotice health={health} onGo={onGo} />}
      {missing.length > 0 && !none && <Notice tone="bad" title={`${missing.map((r) => r.name).join(', ')} not installed`}>Chats on {missing.length === 1 ? 'this agent' : 'these agents'} cannot start until it is installed. Settings lists what each needs.</Notice>}
      <BriefLine facts={buildBrief(data, schedules, inbox.items)} onGo={onGo} />
      <DecisionList onGo={onGo} onSay={onSay} onAttend={onAttend} />
      <ProjectNotes attention={attention} onGo={onGo} />
      {!has && <SampleControl onChanged={onChanged} quiet={!!health && none} />}
      {!has && <StartWithProject skills={data.skills.total} mcp={mcp?.total ?? null} onGo={onGo} />}
      {has && <GettingStarted onGo={onGo} project={project} guide={guide} />}
      <div className="self-start"><NotifyControl waiting={!!needs} /></div>
    </>
  );

  return <AskErza hero className="min-w-0 flex-1" projectId={null} onGo={onGo} before={before} chips={chips} onAnswer={onAnswer} />;
}
