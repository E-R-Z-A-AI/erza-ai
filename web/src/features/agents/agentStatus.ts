import { Activity, AlertTriangle, CheckCircle2, CircleDashed, MinusCircle } from 'lucide-react';
import { isActiveSession, type AgentProbeResponse, type AgentProfile, type HealthResponse, type SessionSummary } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const READY: StateLook = { label: 'Ready', tone: 'ok', icon: CheckCircle2 };
const IN_USE: StateLook = { label: 'In use', tone: 'ok', icon: Activity, hint: 'A chat is running on it now' };
export const UNCHECKED: StateLook = { label: 'Not checked yet', tone: 'neutral', icon: CircleDashed, hint: 'Its tool test has not been run' };
export const NOT_INSTALLED: StateLook = { label: 'Not installed', tone: 'bad', icon: MinusCircle, hint: 'Its program is not on this computer' };
const attention = (hint?: string): StateLook => ({ label: 'Needs attention', tone: 'bad', icon: AlertTriangle, hint });

export const inUse = (sessions: SessionSummary[], ids: string[]) => sessions.some((s) => ids.includes(s.profileId ?? '') && isActiveSession(s.status));

type Health = Pick<HealthResponse, 'providers'> | null | undefined;

type Provider = Pick<HealthResponse['providers'][number], 'tool'>;
// Only a runtime with a program to install can be missing: the bridge gives an install hint for exactly those.
// A runtime with no program of its own, or one ERZA does not check (an ACP program), counts as installed.
const lacksProgram = (p: Provider): boolean => !p.tool.found && Boolean(p.tool.fix);

export const installed = (health: Health, runtime: string): boolean => {
  const p = health?.providers.find((x) => x.id === runtime);
  return !p || !lacksProgram(p);
};

// Runtimes the person relies on whose program is not here; the rail and Home count the same ones.
export const missingRuntimes = <P extends HealthResponse['providers'][number]>(health: { providers: P[] } | null | undefined): P[] =>
  (health?.providers ?? []).filter((p) => lacksProgram(p) && p.inUse !== false);

// The one answer to "is this agent ready?" for every screen. Each word comes from a result that exists: the program
// check, ERZA's availability check, the model's tool test, a running session. Nothing is inferred.
export function agentLook(p: AgentProfile, opts: { probe?: AgentProbeResponse | null; busy?: boolean; health?: Health } = {}): StateLook {
  const probe = opts.probe ?? p.probe ?? null;
  if (p.builtin && !installed(opts.health, p.runtime)) return NOT_INSTALLED;
  if (!p.available) return attention(p.problem ?? undefined);
  if (probe && !probe.ok) return attention(probe.detail);
  if (opts.busy) return IN_USE;
  if (p.local && !probe) return UNCHECKED;
  return READY;
}

export const isReady = (look: StateLook): boolean => look === READY || look === IN_USE;

export const readyAgents = (profiles: AgentProfile[], health: Health): AgentProfile[] => profiles.filter((p) => isReady(agentLook(p, { health })));

// null while either answer is still loading, so nothing is claimed before both are in.
export const noAgentReady = (profiles: AgentProfile[] | null, health: Health): boolean | null => (profiles && health ? readyAgents(profiles, health).length === 0 : null);

// unchecked: a local model whose tool test has not run; it can still be asked, so it is no reason to stop anyone.
export type AgentsState = 'ready' | 'unchecked' | 'none';
export function agentsState(profiles: AgentProfile[] | null, health: Health): AgentsState | null {
  if (!profiles || !health) return null;
  const looks = profiles.map((p) => agentLook(p, { health }));
  return looks.some(isReady) ? 'ready' : looks.includes(UNCHECKED) ? 'unchecked' : 'none';
}

const RANK = ['Needs attention', 'Not installed', 'Not checked yet', 'In use', 'Ready'];

export function groupLook(looks: StateLook[]): StateLook {
  return [...looks].sort((a, b) => RANK.indexOf(a.label) - RANK.indexOf(b.label))[0] ?? UNCHECKED;
}
