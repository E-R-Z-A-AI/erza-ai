import type { Refs } from './agent/refs.ts';

type Issue = { message: string; at: string; level: 'error' | 'warning' };

// What publish says about the persona a step runs as: whether it exists, and how its read-only limit is kept on its agent.
export function personaStepIssues(c: { personaId: string; asks?: string[]; members?: unknown[] }, refs: Refs): Issue[] {
  if (!refs.persona) return [];
  const p = refs.persona(c.personaId);
  if (!p) return c.members ? [] : [{ level: 'error', at: 'personaId', message: `There is no persona "${c.personaId}" on this computer, so this step cannot start. Create it, or choose another persona.` }];
  if (p.enforcedBy !== 'copy') return [];
  if (c.asks?.length || c.members) return [{ level: 'error', at: 'personaId', message: `${p.name} runs on an agent that does not ask ERZA before acting, so it can be kept read-only only inside a throwaway copy of the project. There it works alone: it cannot ask or hand work to other personas.` }];
  return [{ level: 'warning', at: 'personaId', message: `${p.name} runs on an agent that does not ask ERZA before acting, so this step runs it in a throwaway copy of the project. Whatever it writes there is discarded and only its answer comes back. The project must be a git repository with at least one commit.` }];
}
