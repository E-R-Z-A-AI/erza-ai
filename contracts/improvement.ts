export type ImprovementTarget =
  | { kind: 'skill'; skillId: string }
  | { kind: 'persona-instructions'; personaId: string };

export type ImprovementState = 'open' | 'applied' | 'rejected';

export interface ImprovementProposal {
  id: string;
  target: ImprovementTarget;
  before: string;
  after: string;
  reason: string;
  evidence: { sessionId: string; note: string }[];
  createdAt: string;
  state: ImprovementState;
}

// approveHere: false on a phone, the token file or another device, where Approve is refused.
export interface ImprovementResponse { proposals: ImprovementProposal[]; approveHere: boolean }

export const targetKey = (t: ImprovementTarget): string => `${t.kind}:${t.kind === 'skill' ? t.skillId : t.personaId}`;
