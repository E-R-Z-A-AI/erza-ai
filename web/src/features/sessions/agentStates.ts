import { CheckCircle2, CircleDashed, Gauge, HelpCircle, LogIn, MinusCircle, XCircle } from 'lucide-react';
import type { AgentChoice, AgentGroup, AgentStateKind } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const AGENT_STATE: Record<AgentStateKind, StateLook> = {
  ready: { label: 'Ready', tone: 'ok', icon: CheckCircle2 },
  limited: { label: 'At its limit', tone: 'warn', icon: Gauge },
  'signed-out': { label: 'Not signed in', tone: 'bad', icon: LogIn },
  untested: { label: 'Not checked yet', tone: 'neutral', icon: CircleDashed },
  'test-failed': { label: 'Failed its test', tone: 'bad', icon: XCircle },
  unavailable: { label: 'Cannot run here', tone: 'bad', icon: MinusCircle },
  unknown: { label: 'Not checked yet', tone: 'neutral', icon: HelpCircle },
};

export const GROUP_LABEL: Record<AgentGroup, string> = {
  subscription: 'Your subscriptions',
  local: 'Models on this computer',
  service: 'Services you added',
  program: 'Programs',
};

const time = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

// One line under the agent's name; the whole detail shows for the chosen agent.
export function stateLine(c: AgentChoice): string {
  const { kind, detail, until } = c.state;
  if (kind === 'limited' && until) return `Usage limit until ${time(until)}`;
  const where = c.group === 'local' && c.profile.service ? `${c.profile.service} · ` : '';
  if (kind === 'ready' && c.group === 'local') return where + (c.profile.probe?.context ? `Passed its tool test, ${Math.round(c.profile.probe.context / 1024)}k context` : 'Passed its tool test; its server did not say its context');
  if (kind === 'untested') return `${where}Choose it to run its tool test`;
  if (kind === 'ready' || kind === 'unknown') return c.profile.model && c.group !== 'local' ? `Model ${c.profile.model}` : kind === 'unknown' ? 'Sign-in is checked when the chat starts' : '';
  const first = detail.split(/(?<=\.)\s/)[0].replace(/^(Cannot work as an agent here|Local; failed its tool test[^:]*): /, '');
  return where + first.charAt(0).toUpperCase() + first.slice(1);
}

const ORDER: AgentStateKind[] = ['ready', 'unknown', 'limited', 'untested', 'signed-out', 'test-failed', 'unavailable'];
export const byState = (a: AgentChoice, b: AgentChoice) => ORDER.indexOf(a.state.kind) - ORDER.indexOf(b.state.kind);
