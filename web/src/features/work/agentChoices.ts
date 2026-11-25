import type { CardAssignee } from '../../../../contracts/board.ts';
import { agentOptions, GROUP_PERSONAS, useAgentProfiles } from '../agents/index.ts';
import type { ComboOption } from '../../shared/Combobox.tsx';
import { usePersonas } from '../personas/index.ts';

export interface AgentChoice extends ComboOption { short: string; body: { personaId: string } | { profileId: string } | { auto: true } }

export const AUTO_VALUE = 'auto:erza';
export const isAuto = (c: AgentChoice | null): boolean => !!c && 'auto' in c.body;

// A persona and an agent share one picker; a persona's value carries its prefix so the two never collide.
export function useAgentChoices(projectId?: string) {
  const ready = (useAgentProfiles().profiles ?? []).filter((p) => p.available);
  const personas = usePersonas(projectId).personas ?? [];
  const choices: AgentChoice[] = [
    { value: AUTO_VALUE, label: 'Auto', detail: 'ERZA picks an agent for each card', short: 'Auto', body: { auto: true } },
    ...personas.map((p) => ({ value: `persona:${p.id}`, label: `${p.name} · persona`, group: GROUP_PERSONAS, row: p.name, short: p.name, body: { personaId: p.id } })),
    ...agentOptions(ready).map((o) => ({ ...o, short: ready.find((p) => p.id === o.value)?.label ?? o.label, body: { profileId: o.value } })),
  ];
  return { choices, personas };
}

export const assigneeKey = (a: CardAssignee | null): string => (!a ? '' : a.kind === 'person' ? 'person' : a.kind === 'persona' ? `persona:${a.personaId}` : `agent:${a.profileId}`);

export function assigneeOf(key: string): CardAssignee | null {
  if (!key) return null;
  if (key === 'person') return { kind: 'person' };
  if (key.startsWith('persona:')) return { kind: 'persona', personaId: key.slice('persona:'.length) };
  return key.startsWith('agent:') ? { kind: 'agent', profileId: key.slice('agent:'.length) } : null;
}

// The agent a card names for itself wins over the one picked for the board.
export function choiceFor(choices: AgentChoice[], picked: AgentChoice | null, assignee: CardAssignee | null): AgentChoice | null {
  const key = assignee?.kind === 'persona' ? `persona:${assignee.personaId}` : assignee?.kind === 'agent' ? assignee.profileId : null;
  return (key && choices.find((c) => c.value === key || c.also?.includes(key))) || picked;
}
