import type { AdapterDef } from './adapter.ts';
import type { DecisionAnswer, DecisionQuestion } from '../types.ts';

interface Reply { answers?: Record<string, DecisionAnswer> }

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const probs = (v: unknown) => !!v && typeof v === 'object' && Object.values(v).every(num);

export function wellShaped(q: DecisionQuestion, a: DecisionAnswer | undefined): boolean {
  if (!a || a.type !== q.type) return false;
  if (a.type === 'noul') return num(a.noul);
  if (a.type === 'choice') return q.type === 'choice' && typeof a.choice === 'string' && Object.hasOwn(q.criteria, a.choice) && probs(a.probabilities);
  return num(a.score) && probs(a.probabilities);
}

// docs.typesafe.ai/go/api: POST {base}/v1/systemone with model, state and questions; Laya's laya-serve takes the same body.
export const systemone: AdapterDef = {
  needsModel: true,
  probe: '/v1/models',
  build: {
    decisions: (g) => ({
      id: g.id,
      async ask(state, questions, signal) {
        const body = await g.json<Reply>('/v1/systemone', { model: g.settings.model, state, questions }, signal);
        const missing = Object.entries(questions).filter(([k, q]) => !wellShaped(q, body.answers?.[k])).map(([k]) => k);
        if (missing.length) throw new Error(`The answer is missing or malformed for ${missing.join(', ')}.`);
        return body.answers!;
      },
    }),
  },
};
