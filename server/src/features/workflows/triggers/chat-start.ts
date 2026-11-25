import type { WorkflowChatReply } from '../../../../../contracts/workflow-chat.ts';
import { HttpError } from '../../../shared/http.ts';
import { localOwner, type Scope } from '../../access/index.ts';
import type { RunService } from '../engine/service.ts';
import type { Subscriber, Subscribers } from './subscribers.ts';

export interface ChatStartDeps { subscribers: Pick<Subscribers, 'of'>; service: Pick<RunService, 'start'>; scope: Scope }

// A linked workflow the project's own chat starts: listed only in that project.
export async function chatStarters(d: Pick<ChatStartDeps, 'subscribers'>, projectId?: string | null): Promise<Subscriber[]> {
  if (!projectId) return [];
  return (await d.subscribers.of('trigger.manual')).filter((s) => s.chatStart && s.projectId === projectId);
}

// here: the message came from the ERZA page on this computer, the only sender phase 1 accepts; such a start is a person's start by hand.
export async function startFromChat(d: ChatStartDeps, workflowId: string, message: string, projectId: string | null | undefined, here: boolean): Promise<WorkflowChatReply | null> {
  const target = (await d.subscribers.of('trigger.manual')).find((s) => s.workflowId === workflowId && s.chatStart);
  if (!target) return null;
  if (!projectId || target.projectId !== projectId) throw new HttpError('This workflow belongs to another project, so it cannot be started from this one.', 403, 'workflow-other-project');
  if (!here) throw new HttpError('A project workflow is started from chat only on this computer, from the ERZA page.', 403, 'not-here');
  const runId = await d.service.start({ workflowId, input: target.takesMessage ? { message } : {}, scope: d.scope, actor: localOwner(), projectId, trigger: { kind: 'manual', id: 'chat' } });
  return { runId, status: 'running', reply: `Started the workflow; its summary arrives when it ends. Follow it at #/workflows/${projectId}/${workflowId}.`, replies: [], citations: [], awaiting: false, failure: null, started: true };
}
