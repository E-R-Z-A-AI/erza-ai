const count = (n: number, what: string, state: string) => `${n} ${what}${n === 1 ? '' : 's'} ${state}`;

// The rail's one-line readiness, from the same answers as Home and Models: no ready agent first, then runtimes the
// person relies on that are not installed, then the tools ERZA itself needs.
export function readinessLabel(bridgeError: string | null, noneReady: boolean, agentsMissing: number, toolsMissing: number): string {
  if (bridgeError) return 'Bridge not reachable';
  if (noneReady) return 'No agent ready';
  if (agentsMissing) return count(agentsMissing, 'agent', 'not installed');
  if (toolsMissing) return count(toolsMissing, 'tool', 'missing');
  return 'Agents ready';
}
