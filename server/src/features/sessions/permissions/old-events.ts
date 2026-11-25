import type { DecidedBy, DecisionRef, SessionEvent } from '../../../../../contracts/api.ts';

type Approval = Extract<SessionEvent, { kind: 'approval' }>;

// Entries from before decisions carried a reference: the layer is read from decidedBy and the wording ERZA gave, never guessed beyond that.
export function inferRef(e: Approval): DecisionRef | null {
  if (e.ref) return e.ref;
  const said = e.reason ?? '';
  let layer: DecidedBy | null = null;
  if (e.state === 'expired') layer = 'timeout';
  else if (e.decidedBy === 'floor') layer = /data guard/i.test(said) ? 'dataGuard' : /outside the files|read-only shell commands/i.test(said) ? 'teamScope' : /could not check/i.test(said) ? 'error' : 'floor';
  else if (e.decidedBy === 'policy') layer = /MCP tool policy/i.test(said) ? 'mcp' : /persona/i.test(said) ? 'persona' : /could not check/i.test(said) ? 'error' : 'policy';
  else if (e.decidedBy) layer = e.decidedBy;
  return layer ? { layer, ...(e.tier ? { tier: e.tier } : {}), fact: said } : null;
}
