import type { AgentGroup, AgentState, AutoDecision, AutoSkip, TaskKind } from '../../../../contracts/api.ts';
import type { Classified } from './kinds.ts';

export interface Candidate { id: string; label: string; model: string | null; group: AgentGroup; state: AgentState; probeMs: number | null; context: number | null }
export interface AutoSettings { order: string[]; local: boolean; localKinds: TaskKind[]; localModels: string[]; localMaxChars: number }
export interface AutoInput { prompt: string; classified: Classified; candidates: Candidate[]; settings: AutoSettings }

const LOCAL = 'local';

// Named models first in the order given, then the fastest to pass its tool test.
function localOrder(locals: Candidate[], named: string[]): Candidate[] {
  const rank = (c: Candidate) => { const i = named.indexOf(c.model ?? c.id); return i < 0 ? named.length : i; };
  return [...locals].sort((a, b) => rank(a) - rank(b) || (a.probeMs ?? Infinity) - (b.probeMs ?? Infinity) || a.id.localeCompare(b.id));
}

function ordered(candidates: Candidate[], s: AutoSettings): Candidate[] {
  const named = new Set(s.order);
  const out: Candidate[] = [];
  for (const token of s.order) {
    if (token === LOCAL) out.push(...localOrder(candidates.filter((c) => c.group === 'local' && !named.has(c.id)), s.localModels));
    else { const c = candidates.find((x) => x.id === token); if (c) out.push(c); }
  }
  return [...new Set(out)];
}

function skipReason(c: Candidate, kind: TaskKind, length: number, s: AutoSettings): string | null {
  if (c.group === 'local') {
    if (!s.local) return 'local models are off for Auto in settings';
    if (!s.localKinds.includes(kind)) return kind === 'unknown' ? 'the kind of work is unclear, so a local model is not trusted with it' : `a local model is not trusted with ${kind} work`;
    if (length > s.localMaxChars) return 'the request is longer than a local model handles well';
    if (c.state.kind === 'untested') return 'its tool test has not been run';
    if (c.state.kind === 'test-failed') return 'it failed its tool test';
    if (c.state.kind === 'ready' && c.context === null) return 'its server does not say how much context it has, so Codex may not fit';
  }
  if (c.state.kind === 'limited') return `its usage limit is reached (${c.state.detail})`;
  if (c.state.kind === 'signed-out') return 'it is not signed in';
  if (c.state.kind === 'unavailable') return c.state.detail || 'it cannot be used now';
  return null;
}

// Pure and deterministic: the person's order, skipping what cannot take the request now; a local model is taken only
// for the kinds of work the person allowed it, and never untested.
export function resolveAgent({ prompt, classified, candidates, settings }: AutoInput): AutoDecision {
  const { kind } = classified;
  const length = prompt.trim().length;
  const list = ordered(candidates, settings);
  const skipped: AutoSkip[] = [];
  for (const [i, c] of list.entries()) {
    const why = skipReason(c, kind, length, settings);
    if (why) { skipped.push({ agentId: c.id, label: c.label, reason: why }); continue; }
    const unsure = c.state.kind === 'unknown' ? `; its state could not be checked (${c.state.detail})` : '';
    const place = i === 0 ? 'it is first in your order' : 'it is the first agent in your order that can take this';
    const reason = c.group === 'local' ? `${place}, and this reads as ${kind} work (${classified.why}), which you let a local model take` : place;
    return { agentId: c.id, label: c.label, kind, reason: reason + unsure, skipped };
  }
  return { agentId: null, label: null, kind, reason: list.length ? 'no agent in your order can take this now; choose one yourself' : 'your order names no agent this bridge offers; choose one yourself', skipped };
}
