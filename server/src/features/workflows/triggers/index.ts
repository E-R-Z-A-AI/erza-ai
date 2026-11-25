import type { WorkflowChatTarget } from '../../../../../contracts/workflows.ts';
import type { InboxResponse } from '../../../../../contracts/inbox.ts';
import type { Scope } from '../../access/index.ts';
import type { AppEvent } from '../../events/index.ts';
import { rootRunSince } from '../engine/open-runs.ts';
import type { RunStore } from '../engine/run-store.ts';
import type { RunService } from '../engine/service.ts';
import type { WorkflowStore } from '../store.ts';
import { chat, conversation, endHandoff, say, type ChatDeps, type ChatReply } from './chat.ts';
import { chatStarters, startFromChat } from './chat-start.ts';
import { FileTriggers, type FileTriggerDeps } from './file-triggers.ts';
import { InboxTrigger } from './inbox-trigger.ts';
import { onRunFinished } from './run-triggers.ts';
import { ServiceTriggers } from './service-trigger.ts';
import { inScope, Subscribers } from './subscribers.ts';

export interface TriggerSettings { chainDepth: number; inputChars: number; inboxMs: number; inboxIdleMs?: number; fileDebounceMs: number; fileBatchMs: number; fileBatchMax: number; fileIgnore: string[]; chatWaitMs: number; chatPollMs: number }
export interface TriggerDeps {
  scope: Scope;
  settings: TriggerSettings;
  runs: RunStore;
  service: () => RunService;
  workflows: Pick<WorkflowStore, 'list' | 'get' | 'version'>;
  on: (listener: (event: AppEvent) => void) => () => void;
  projectPath: FileTriggerDeps['projectPath'];
  gitIgnored: FileTriggerDeps['gitIgnored'];
  changesRefused: FileTriggerDeps['refused'];
  warn: (line: string) => void;
}

// What starts a workflow besides a person, a schedule or a webhook; started once by the app.
export class WorkflowTriggers {
  private readonly d: TriggerDeps;
  private readonly subscribers: Subscribers;
  private readonly files: FileTriggers;
  readonly services: ServiceTriggers;
  private inbox: InboxTrigger | null = null;
  private off: (() => void) | null = null;

  constructor(deps: TriggerDeps) {
    this.d = deps;
    this.subscribers = new Subscribers({ workflows: deps.workflows, service: { start: (r) => deps.service().start(r) }, warn: deps.warn });
    this.services = new ServiceTriggers(this.subscribers);
    this.files = new FileTriggers({ subscribers: this.subscribers, projectPath: deps.projectPath, ignoredNames: deps.settings.fileIgnore, debounceMs: deps.settings.fileDebounceMs, batchMs: deps.settings.fileBatchMs, batchMax: deps.settings.fileBatchMax, ranSince: (wid, pid, since) => rootRunSince(deps.runs, wid, pid, since), gitIgnored: deps.gitIgnored, warn: deps.warn, refused: deps.changesRefused });
  }

  start(): void {
    if (this.off) return;
    const { settings: s } = this.d;
    this.off = this.d.on((e) => {
      this.inbox?.poke();
      if (e.name === 'workflow-run-finished') void onRunFinished({ subscribers: this.subscribers, runs: this.d.runs, workflows: this.d.workflows, chainDepth: s.chainDepth, inputChars: s.inputChars }, e).catch((err: Error) => this.d.warn(`Workflow triggers: ${err.message}`));
      if (e.name === 'workflow-published' || e.name === 'project-added' || e.name === 'project-removed') void this.files.sync().catch((err: Error) => this.d.warn(`File triggers: ${err.message}`));
    });
    void this.files.sync().catch(() => {});
  }

  syncFiles(): void { void this.files.sync().catch((err: Error) => this.d.warn(`File triggers: ${err.message}`)); }

  startInbox(read: () => Promise<InboxResponse>): void {
    this.inbox ??= new InboxTrigger({ subscribers: this.subscribers, read, warn: this.d.warn, idleMs: this.d.settings.inboxIdleMs });
    this.inbox.start(this.d.settings.inboxMs);
  }

  private get chats(): ChatDeps {
    return { subscribers: this.subscribers, runs: this.d.runs, workflows: this.d.workflows, service: { resumeEvent: (...a) => this.d.service().resumeEvent(...a) }, waitMs: this.d.settings.chatWaitMs, pollMs: this.d.settings.chatPollMs };
  }

  // A workflow that starts on chat takes the message; else a linked project workflow set to start from chat starts a run.
  async chat(workflowId: string, message: string, messageId?: string, conversationId?: string, projectId?: string | null, here = false): Promise<ChatReply | null> {
    const answer = await chat(this.chats, workflowId, message, messageId, conversationId, projectId);
    if (answer || conversationId) return answer;
    return startFromChat({ subscribers: this.subscribers, service: this.d.service(), scope: this.d.scope }, workflowId, message, projectId, here);
  }

  say(runId: string, message: string, by: string): Promise<ChatReply> { return say(this.chats, runId, message, by); }

  conversation(runId: string): Promise<ChatReply> { return conversation(this.chats, runId); }

  endHandoff(runId: string, outcome: 'back' | 'timeout', by: string): Promise<ChatReply> { return endHandoff(this.chats, runId, outcome, by); }

  // projectId: only workflows whose live version names this project or none; without it, all of them.
  async chatTargets(projectId?: string): Promise<WorkflowChatTarget[]> {
    const live = new Set((await this.subscribers.of('trigger.chat')).filter((s) => inScope(s, projectId)).map((s) => s.workflowId));
    const starts = new Set((await chatStarters({ subscribers: this.subscribers }, projectId)).map((s) => s.workflowId));
    return (await this.d.workflows.list()).filter((w) => live.has(w.id) || starts.has(w.id)).map((w) => ({ id: w.id, name: w.name, ...(starts.has(w.id) && !live.has(w.id) ? { starts: true } : {}) }));
  }

  stop(): void { this.off?.(); this.off = null; this.inbox?.stop(); this.files.stop(); }
}
