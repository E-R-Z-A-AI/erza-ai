import type { AgentRuntime, ProviderDescriptor } from '../../contracts/api.ts';
import type { AgentProfiles } from '../../server/src/features/agents/index.ts';
import type { ProviderAdapter, TurnContext } from '../../server/src/features/sessions/index.ts';

// Test-only runtime driving the same TurnContext as a real SDK turn; the bridge never registers it.
export function scriptedProvider(id: string, run: (ctx: TurnContext) => Promise<void>, descriptor: Partial<ProviderDescriptor> = {}): ProviderAdapter {
  return {
    descriptor: {
      id,
      name: `Scripted ${id}`,
      modes: [{ value: 'default', asks: true, label: 'Default', note: 'Scripted.' }, { value: 'careful', label: 'Careful', note: 'Scripted.' }],
      defaultMode: 'default',
      capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false },
      notes: [],
      notice: null,
      ...descriptor,
    },
    bundledLabel: 'scripted, no executable',
    signInHint: `Sign in to ${id} first.`,
    executable: () => null,
    runTurn: run,
  };
}

// Agent profiles come only from the real runtimes, so a team test offers its scripted runtimes as profiles too.
export function offerAsProfiles(agents: AgentProfiles, adapters: ProviderAdapter[]): void {
  const scripted = new Map(adapters.map((a) => [a.descriptor.id, a.descriptor]));
  const snapshot = agents.snapshot.bind(agents);
  const resolve = agents.resolve.bind(agents);
  agents.snapshot = () => [...snapshot(), ...[...scripted.values()].map((d) => ({
    id: d.id, label: d.name, runtime: d.id as AgentRuntime, model: null, local: false, service: null, description: '', modes: d.modes, available: true, problem: null, builtin: true,
  }))];
  agents.resolve = (id) => (scripted.has(id) ? { id, runtime: id as AgentRuntime, model: null } : resolve(id));
}
