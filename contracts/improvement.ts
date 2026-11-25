export type ImprovementTarget =
  | { kind: 'skill'; skillId: string }
  | { kind: 'persona-instructions'; personaId: string }
  // Level 2b, data: one step of a workflow's draft, or a new workflow drafted from a repeated sequence of tools.
  | { kind: 'workflow-step'; workflowId: string; nodeId: string }
  | { kind: 'workflow-new'; sequence: string };

export type ImprovementState = 'open' | 'applied' | 'rejected';

export interface ImprovementProposal {
  id: string;
  target: ImprovementTarget;
  before: string;
  after: string;
  reason: string;
  evidence: { sessionId?: string; runId?: string; note: string }[];
  createdAt: string;
  state: ImprovementState;
}

// approveHere: false on a phone, the token file or another device, where Approve is refused.
export interface ImprovementResponse { proposals: ImprovementProposal[]; approveHere: boolean }

export const isDataTarget = (t: ImprovementTarget): t is Extract<ImprovementTarget, { kind: 'workflow-step' | 'workflow-new' }> => t.kind === 'workflow-step' || t.kind === 'workflow-new';

export const targetKey = (t: ImprovementTarget): string => {
  switch (t.kind) {
    case 'skill': return `skill:${t.skillId}`;
    case 'persona-instructions': return `persona-instructions:${t.personaId}`;
    case 'workflow-step': return `workflow-step:${t.workflowId}/${t.nodeId}`;
    case 'workflow-new': return `workflow-new:${t.sequence}`;
  }
};
