import type { DecisionAnswer, DecisionQuestion, DecisionService } from '../../server/src/features/models/index.ts';

export const choice = (pick: string, p: number, others: string[] = []): DecisionAnswer => ({ type: 'choice', choice: pick, probabilities: { [pick]: p, ...Object.fromEntries(others.map((o) => [o, (1 - p) / others.length])) } });
export const noul = (p: number): DecisionAnswer => ({ type: 'noul', noul: p });

export class ScriptedDecisions implements DecisionService {
  readonly id = 'fake-decisions';
  readonly calls: { state: unknown; questions: Record<string, DecisionQuestion> }[] = [];
  replies: (Record<string, DecisionAnswer> | Error)[];
  constructor(...replies: (Record<string, DecisionAnswer> | Error)[]) { this.replies = replies; }
  async ask(state: unknown, questions: Record<string, DecisionQuestion>): Promise<Record<string, DecisionAnswer>> {
    this.calls.push({ state, questions });
    const next = this.replies.shift() ?? {};
    if (next instanceof Error) throw next;
    return next;
  }
}
