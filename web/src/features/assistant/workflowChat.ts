import type { AssistantRouteResponse } from '../../../../contracts/api.ts';
import type { Citation } from '../../../../contracts/workflow-chat.ts';

export interface WorkflowConversation { workflowId: string; runId: string }
export interface WorkflowTurn { asked: string; answered: string; sources: string[]; projectId: string; citations?: Citation[] }
export interface WorkflowSent { turn: WorkflowTurn | null; conversation: WorkflowConversation | null; inbox: boolean }

// A reply only continues the run it answers, and only while the same workflow is chosen.
export function workflowBody(text: string, workflowId: string, projectId: string, open: WorkflowConversation | null): Record<string, unknown> {
  return { text, workflowId, projectId, ...(open?.workflowId === workflowId ? { conversationId: open.runId } : {}) };
}

export function workflowSent(text: string, workflowId: string, projectId: string, r: AssistantRouteResponse): WorkflowSent {
  const answer = r.answer;
  return {
    turn: answer ? { asked: text, answered: answer.text, sources: answer.sources, projectId, ...(r.workflow?.citations?.length ? { citations: r.workflow.citations } : {}) } : null,
    conversation: r.workflow?.awaiting ? { workflowId, runId: r.workflow.runId } : null,
    inbox: r.workflow?.inbox === true,
  };
}
