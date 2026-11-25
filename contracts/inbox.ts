import type { ViewId } from './guide.ts';

// What is waiting for the person, derived on request from the features that own it; nothing here is stored but a dismissal.
export const INBOX_KINDS = ['approval', 'session', 'memory', 'proposal', 'background', 'skill', 'schedule', 'health', 'copy', 'card', 'note'] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];
// One and many of each kind, as a count reads in a sentence.
export const INBOX_KIND_WORDS: Record<InboxKind, [string, string]> = {
  approval: ['decision', 'decisions'], session: ['stopped session', 'stopped sessions'], memory: ['memory to keep', 'memories to keep'],
  proposal: ['proposal', 'proposals'], background: ['background-work question', 'background-work questions'], skill: ['skill to review', 'skills to review'], schedule: ['scheduled run', 'scheduled runs'],
  health: ['setup item', 'setup items'], copy: ['set of changes', 'sets of changes'], card: ['card to review', 'cards to review'], note: ['note', 'notes'],
};
// Where the thing lives. view 'inbox' with a focus means it is reviewed on the inbox itself (a skill draft).
// details: the session opens with its details beside it, where its changes and its board card are settled.
export interface InboxOpen { label: string; view: ViewId; projectId: string | null; sessionId?: string; focus?: string; details?: boolean; workflowId?: string; path?: string }
// One existing request that settles the item in place; done is what to tell the person once it is.
// confirm: the first click only arms it and a second click sends it.
export interface InboxCall { label: string; done: string; method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: Record<string, unknown>; confirm?: true }
// One workflow step that waits for a person: everything needed to decide, in the words shown on every screen and in chat.
export interface ApprovalCard {
  runId: string; interruptId: string; workflowId: string; workflowName: string; step: string;
  // The step's kind, such as human.approval; the screens name the step by it rather than by its id.
  stepType?: string | null;
  question: string; why: string; preview: string;
  onApprove: string; onReject: string;
  // Plain sentence of what approving does outside ERZA; null for a plain go-ahead.
  risk: string | null;
  dueAt: number | null; since: string;
  canNote: boolean; remember: { hours: number } | null;
}
export interface InboxItem {
  id: string; kind: InboxKind; projectId: string | null; projectName: string | null;
  title: string; detail: string; since: string; tone: 'bad' | 'warn' | 'neutral';
  open: InboxOpen; action: InboxCall | null; dismiss: InboxCall | null;
  also?: InboxCall[];
  // A grouped item: the projects it covers, each opening on its own.
  members?: { projectId: string; projectName: string; detail: string }[];
  approval?: ApprovalCard;
  dueAt?: number;
  sample?: true;
}
// counts: everything waiting per kind, before the limits cut the list; unavailable: sources that failed this time.
export interface InboxResponse { items: InboxItem[]; counts: Record<InboxKind, number>; total: number; unavailable: { kind: InboxKind; error: string }[]; moreApprovals?: boolean }

export function approvalToItem(a: ApprovalCard): InboxItem {
  const path = `/api/workflow-runs/${encodeURIComponent(a.runId)}/interrupts/${encodeURIComponent(a.interruptId)}`;
  return {
    id: `workflow-approval:${a.interruptId}`, kind: 'approval', projectId: null, projectName: null, title: `${a.workflowName}: ${a.step}`, detail: a.preview ? `${a.question}
${a.preview}` : a.question,
    since: a.since, tone: 'warn', open: { label: 'Open the run', view: 'workflows', projectId: null, workflowId: a.workflowId, focus: a.runId },
    action: { label: 'Approve', done: 'Approved', method: 'POST', path, body: { decision: 'approve' } },
    dismiss: { label: 'Reject', done: 'Rejected', method: 'POST', path, body: { decision: 'reject' } },
    ...(a.remember ? { also: [{ label: `Approve and remember for ${a.remember.hours} hour${a.remember.hours === 1 ? '' : 's'}`, done: 'Approved and remembered', method: 'POST' as const, path, body: { decision: 'approve', value: { remember: true } } }] } : {}),
    approval: a,
  };
}
