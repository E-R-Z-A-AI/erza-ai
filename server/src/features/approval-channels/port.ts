import type { ApprovalCard } from '../../../../contracts/inbox.ts';

// What a chat can answer: a workflow step, a session's request, or a request the person made in the chat itself.
export type AskKind = 'workflow' | 'session' | 'proposal';

// runsCode: approving runs a command an agent asked for. sendsOut: a tool that reaches outside this computer.
export interface ChannelCard extends ApprovalCard { kind?: AskKind; projectId?: string | null; runsCode?: true; sendsOut?: true }

// The single-use buttons offered with one message; approve is null when the chat may only reject this one.
export interface Offer { approve: string | null; reject: string }

export interface AskSource {
  open(runId: string, interruptId: string): Promise<ChannelCard | null>;
  decide(runId: string, interruptId: string, decision: 'approve' | 'reject', by: string): Promise<void>;
}

// A chat service that can show an approval and carry the answer back through ApprovalAnswers.
export interface ApprovalChannel {
  readonly id: string;
  ready(): Promise<boolean>;
  send(card: ChannelCard, offer: Offer): Promise<string>;
  notice(text: string): Promise<void>;
  settle(ref: string, label: string | null, outcome: string): Promise<void>;
}
