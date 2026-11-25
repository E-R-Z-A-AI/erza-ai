import type { AgentChoice, AgentGroup, AgentProfile, AgentState, SessionSummary } from '../../../../contracts/api.ts';
import type { AccountState } from '../sessions/index.ts';
import { lastLimit } from './limits.ts';

export interface StateInputs {
  account: (runtime: string) => AccountState | null;
  sessions: SessionSummary[];
  isLimit: (text: string) => boolean;
  now: Date;
  holdMs: number;
  // Tokens of context a local model needs for Codex to work at all.
  minContext: number;
}

const when = (iso: string) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function groupOf(p: AgentProfile): AgentGroup {
  if (p.builtin) return 'subscription';
  if (p.runtime === 'acp') return 'program';
  return p.local ? 'local' : 'service';
}

// A runtime's own account: what it reports now first, then what its last session said about a limit.
function subscriptionState(p: AgentProfile, s: StateInputs): AgentState {
  const account = s.account(p.runtime);
  if (account?.signedIn === false) return { kind: 'signed-out', detail: account.detail, until: null };
  if (account?.limited) return { kind: 'limited', detail: account.until ? `Usage limit reached; it resets ${when(account.until)}.` : account.detail, until: account.until };
  const held = lastLimit(s.sessions, p.runtime, s.isLimit, s.now, s.holdMs);
  if (held) return { kind: 'limited', detail: `Its last session hit the usage limit; ${held.assumed ? 'assumed to last until' : 'it resets'} ${when(held.until.toISOString())}.`, until: held.until.toISOString() };
  if (account?.signedIn) return { kind: 'ready', detail: account.detail, until: null };
  return { kind: 'unknown', detail: account?.detail ?? 'Sign-in is checked when the session starts.', until: null };
}

const thousands = (n: number) => `${Math.round(n / 1024)}k`;

function localState(p: AgentProfile, minContext: number): AgentState {
  const probe = p.probe;
  if (!probe) return { kind: 'untested', detail: 'Local and not tested: its tool test has not been run.', until: null };
  if (!probe.ok) return { kind: 'test-failed', detail: `Local; failed its tool test ${when(probe.at)}: ${probe.detail}`, until: null };
  if (probe.context && probe.context < minContext) {
    return {
      kind: 'unavailable', until: null,
      detail: `Cannot work as an agent here: it has ${thousands(probe.context)} tokens of context and Codex needs at least ${thousands(minContext)} to start. `
        + `In the Ollama app open Settings and set Context length to ${thousands(minContext)} or more (for ollama serve, set OLLAMA_CONTEXT_LENGTH=${minContext}), then test it again. The model then takes more memory.`,
    };
  }
  const context = probe.context ? ` with ${thousands(probe.context)} tokens of context` : '; its context size is not known';
  return { kind: 'ready', detail: `Local; passed its tool test ${when(probe.at)}${context}. That shows it can call a tool, not that it can do real work.`, until: null };
}

export function stateOf(p: AgentProfile, s: StateInputs): AgentState {
  if (!p.available) return { kind: 'unavailable', detail: p.problem ?? 'It cannot be used now.', until: null };
  const group = groupOf(p);
  if (group === 'subscription') return subscriptionState(p, s);
  if (group === 'local') return localState(p, s.minContext);
  return { kind: 'ready', detail: p.problem ?? (group === 'program' ? 'Starts its own program; its sign-in is checked when the session starts.' : `Sends requests to ${p.service ?? 'its provider'}.`), until: null };
}

export const choicesOf = (profiles: AgentProfile[], s: StateInputs): AgentChoice[] => profiles.map((profile) => ({ profile, group: groupOf(profile), state: stateOf(profile, s) }));
