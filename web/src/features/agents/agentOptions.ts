import type { AgentProfile } from '../../../../contracts/agents.ts';
import type { ComboOption } from '../../shared/comboOption.ts';

export const GROUP_LOCAL = 'Local models';
export const GROUP_API = 'Your API profiles';
export const GROUP_PERSONAS = 'Personas';
const DEFAULT_MODEL = 'default';

// A model found on this computer is local:<server>:<model>; a person reads the model.
const isLocal = (p: AgentProfile) => p.local || p.discovered === true || p.id.startsWith('local:');

// One option per choice: a runtime's plain entry and its default-model entry are the same choice, so they collapse into one.
export function agentOptions(profiles: AgentProfile[]): ComboOption[] {
  const runtimeName = new Map(profiles.filter((p) => p.builtin && p.model === null).map((p) => [p.runtime, p.label]));
  const twin = new Set(profiles.filter((p) => p.builtin && p.model === DEFAULT_MODEL).map((p) => p.runtime));
  const out: ComboOption[] = [];
  const order: string[] = [];
  const groupOf = (p: AgentProfile) => (isLocal(p) ? GROUP_LOCAL : !p.builtin ? GROUP_API : runtimeName.get(p.runtime) ?? p.runtime);
  for (const p of profiles) {
    if (p.builtin && p.model === DEFAULT_MODEL && runtimeName.has(p.runtime)) continue;
    const group = groupOf(p);
    if (!order.includes(group)) order.push(group);
    const plain = p.builtin && p.model === null && !isLocal(p);
    const label = plain ? `${group} · default model` : p.label;
    out.push({
      value: p.id, label, group, row: plain ? 'Default model' : p.label.startsWith(`${group} · `) ? p.label.slice(group.length + 3) : p.label,
      disabled: !p.available, detail: p.available ? undefined : p.problem ?? 'Not available', older: p.older === true,
      ...(plain && twin.has(p.runtime) ? { also: [`${p.id}:${DEFAULT_MODEL}`] } : {}),
    });
  }
  const rank = (g: string) => (g === GROUP_LOCAL ? order.length : g === GROUP_API ? order.length + 1 : order.indexOf(g));
  return out.sort((a, b) => rank(a.group ?? '') - rank(b.group ?? ''));
}
