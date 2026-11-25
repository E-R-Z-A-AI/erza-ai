import { randomUUID } from 'node:crypto';
import type { WorkflowChatReply } from '../../../../../contracts/workflow-chat.ts';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import { latestReplies } from '../engine/chat-turns.ts';
import type { Vars } from '../engine/graph.ts';
import { TERMINAL } from '../engine/port.ts';
import type { RunRow, RunStore } from '../engine/run-store.ts';
import type { RunService } from '../engine/service.ts';
import type { WorkflowStore } from '../store.ts';
import type { Subscribers } from './subscribers.ts';

export interface ChatDeps {
  subscribers: Subscribers;
  runs: Pick<RunStore, 'get' | 'interruptsOf'>;
  workflows: Pick<WorkflowStore, 'version'>;
  service: Pick<RunService, 'resumeEvent'>;
  waitMs: number;
  pollMs: number;
}
export type ChatReply = WorkflowChatReply;

const WAIT = 'chat.reply_wait';
const HANDOFF = 'chat.handoff';
const isChat = (n: WorkflowNode) => n.type === WAIT || n.type === 'chat.reply';

async function openWait(d: ChatDeps, run: RunRow, type = WAIT): Promise<{ id: string; node: WorkflowNode } | null> {
  const open = (await d.runs.interruptsOf(run.id, 'open')).filter((i) => i.interrupt.waits?.kind === 'event');
  if (!open.length) return null;
  const nodes = (await d.workflows.version(run.workflowId, run.versionId)).definition.nodes;
  for (const i of open) { const node = nodes.find((n) => n.id === i.nodeId); if (node?.type === type) return { id: i.id, node }; }
  return null;
}

// What the conversation holds for the person now: what was said since they last spoke, and whether the workflow waits on them.
async function replyOf(d: ChatDeps, run: RunRow, wait: { node: WorkflowNode } | null, handoff = false): Promise<ChatReply> {
  const def = (await d.workflows.version(run.workflowId, run.versionId)).definition;
  const history = (wait?.node ?? def.nodes.find(isChat))?.config as { history?: string } | undefined;
  const values = { ...((run.output ?? {}) as Record<string, unknown>), ...((run.vars as Vars).values ?? {}) };
  const said = history?.history ? latestReplies(values[history.history]) : [];
  const entry = def.nodes.find((n) => n.id === def.entry);
  const held = run.status === 'finished' && entry?.type === 'trigger.chat' ? values[(entry.config as { reply: string }).reply] : null;
  const fallback = held === null || held === undefined ? null : typeof held === 'string' ? held : JSON.stringify(held);
  return {
    runId: run.id, status: run.status, reply: said.length ? said.map((m) => m.text).join('\n\n') : fallback, replies: said.map((m) => m.text), citations: said.flatMap((m) => m.citations ?? []),
    awaiting: wait !== null, failure: run.failure, ...(handoff ? { handoff } : {}),
  };
}

async function settle(d: ChatDeps, runId: string): Promise<ChatReply> {
  const end = Date.now() + d.waitMs;
  for (;;) {
    const run = await d.runs.get(runId);
    if (run) {
      const ended = TERMINAL.includes(run.status);
      const wait = ended ? null : await openWait(d, run);
      const staff = ended || wait ? null : await openWait(d, run, HANDOFF);
      if (ended || wait || staff) return replyOf(d, (await d.runs.get(runId)) ?? run, wait, staff !== null);
    }
    if (Date.now() > end) return run ? replyOf(d, run, null) : { runId, status: 'running', reply: null, replies: [], citations: [], awaiting: false, failure: null };
    await new Promise((r) => setTimeout(r, d.pollMs));
  }
}

// The person's next message, delivered to the step that waits for it, then what the workflow says back.
export async function say(d: ChatDeps, runId: string, message: string, by: string): Promise<ChatReply> {
  const run = await d.runs.get(runId);
  if (!run) throw new HttpError('No such conversation.', 404);
  const wait = TERMINAL.includes(run.status) ? null : await openWait(d, run);
  if (!wait) throw new HttpError(TERMINAL.includes(run.status) ? 'This conversation has ended.' : 'The workflow is not waiting for a message right now; it may still be answering the last one.', 409, 'conversation-closed');
  if (!(await d.service.resumeEvent(runId, wait.id, { message }, by))) throw new HttpError('That message was already taken.', 409, 'already-resumed');
  return settle(d, runId);
}

// Inside ERZA nobody is on the staff desk: the person testing ends the handoff by its exit.
export async function endHandoff(d: ChatDeps, runId: string, outcome: 'back' | 'timeout', by: string): Promise<ChatReply> {
  const run = await d.runs.get(runId);
  if (!run) throw new HttpError('No such conversation.', 404);
  const wait = TERMINAL.includes(run.status) ? null : await openWait(d, run, HANDOFF);
  if (!wait) throw new HttpError('This conversation is not handed to staff.', 409, 'conversation-closed');
  if (!(await d.service.resumeEvent(runId, wait.id, { handoff: outcome }, by))) throw new HttpError('The handoff already ended.', 409, 'already-resumed');
  return settle(d, runId);
}

export async function conversation(d: ChatDeps, runId: string): Promise<ChatReply> {
  const run = await d.runs.get(runId);
  if (!run) throw new HttpError('No such conversation.', 404);
  return settle(d, runId);
}

// from: the project it was sent from, null from Home, undefined when the sender did not say; a project-bound one takes only its own or Home.
const reaches = (bound: string | null | undefined, from: string | null | undefined) => !bound || from === null || bound === from;
const OTHER = 'This workflow belongs to another project, so it cannot be sent to from this one.';

// A message to a workflow that starts on chat: it starts a conversation (the run), or goes on with the one named.
export async function chat(d: ChatDeps, workflowId: string, message: string, messageId?: string, conversationId?: string, projectId?: string | null): Promise<ChatReply | null> {
  const target = (await d.subscribers.of('trigger.chat')).find((s) => s.workflowId === workflowId);
  if (target && !reaches(target.projectId, projectId)) throw new HttpError(OTHER, 403, 'workflow-other-project');
  if (conversationId) {
    const run = await d.runs.get(conversationId);
    if (!run || run.workflowId !== workflowId) throw new HttpError('No such conversation with this workflow.', 404);
    if (!reaches(run.projectId, projectId)) throw new HttpError(OTHER, 403, 'workflow-other-project');
    return say(d, conversationId, message, `chat:${messageId ?? randomUUID()}`);
  }
  if (!target) return null;
  const runId = await d.subscribers.start(workflowId, { message }, `chat:${workflowId}`, `chat:${workflowId}:${messageId ?? randomUUID()}`);
  return runId ? settle(d, runId) : null;
}
