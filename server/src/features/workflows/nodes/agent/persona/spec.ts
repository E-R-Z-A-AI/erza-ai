import { z } from 'zod';
import { defineSpec, portName, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'agent.persona', category: 'agent',
  config: z.strictObject({
    personaId: z.string().min(1), prompt: z.string().min(1).max(20_000), output: stateKey,
    continueFrom: z.string().min(1).max(100).optional(),
    receives: z.array(stateKey).max(50).optional(),
    asks: z.array(z.string().min(1)).max(8).refine((a) => new Set(a).size === a.length, 'each persona once').optional(),
    cases: z.array(z.strictObject({ name: portName, description: z.string().min(1).max(300) })).min(2).max(20).refine((c) => new Set(c.map((x) => x.name)).size === c.length, 'each exit once').optional(),
  }),
  ports: (c) => (c.cases ? { in: ['in'], out: [...c.cases.map((x) => x.name), 'default'] } : through), writes: (c) => [c.output],
  help: { summary: 'A persona does one task and its answer is kept in a state key. It is handed the state keys listed in receives, or every key with a value, each marked as data. With exits, the persona picks the way on by a last line "EXIT: <name>"; any other answer takes default. An exit routes the work; it never stands in for your approval. continueFrom names an earlier persona step of the same persona: this step then continues the session of that step (same conversation, copy and permissions) where the agent allows it, and starts a fresh one where it does not. Asks lists personas it may ask for an opinion while it works; they only read, and only in a run you started.', example: 'The Reviewer checks state.draft and leaves by "approved" or "changes".' },
});
