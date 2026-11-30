// Only what stops work is a warning: the bridge, or no agent to work with. One missing runtime or tool is listed inside.
export function readinessLook(bridgeError: string | null, agents: 'ready' | 'unchecked' | 'none' | null): { label: string; warn: boolean } {
  if (bridgeError) return { label: 'Bridge not reachable', warn: true };
  if (agents === null) return { label: 'Checking agents…', warn: false };
  if (agents === 'none') return { label: 'No agent ready', warn: true };
  return { label: agents === 'ready' ? 'Agents ready' : 'Agent not checked yet', warn: false };
}
