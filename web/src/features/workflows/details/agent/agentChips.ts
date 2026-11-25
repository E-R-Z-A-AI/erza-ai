import { profileName } from '../../../../shared/words.ts';
import { summary } from '../guards/guardModel.ts';
import { readAgent, type AgentConfig, type AgentTab } from './agentModel.ts';

export interface Chip { tab: AgentTab; label: string; value: string; warn?: boolean }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ASK = { risky: 'Ask on risky', always: 'Always ask', never: 'Never ask' } as const;

function knowledge(c: AgentConfig): string {
  const parts = c.knowledge.map((k) => (k.kind === 'project' ? 'Project' : k.kind === 'documents' ? (k.ids?.length ? plural(k.ids.length, 'doc') : 'All docs') : 'Vector store'));
  return parts.length ? [...new Set(parts)].join(' + ') : 'None';
}

function memory(c: AgentConfig): string {
  const parts = [c.memory.conversationWindow ? `last ${plural(c.memory.conversationWindow, 'message')}` : '', c.memory.erza.read ? 'ERZA memory' : '', c.memory.erza.write === 'offer' ? 'saves offers' : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Off';
}

// The footer of the agent on the canvas: one short state per part, each opening its tab in the step details.
export function agentChips(raw: unknown, profileLabel: (id: string) => string | null): Chip[] {
  const c = readAgent(raw);
  const model = c.profileId ? (profileLabel(c.profileId) ?? profileName(c.profileId)) : null;
  return [
    { tab: 'model', label: 'Model', value: model ?? 'Choose one', warn: !model },
    { tab: 'tools', label: 'Tools', value: c.tools.length ? plural(c.tools.length, 'tool') : 'None', warn: !c.tools.length && !c.knowledge.length && !c.memory.erza.read && c.memory.erza.write === 'off' },
    { tab: 'knowledge', label: 'Knowledge', value: knowledge(c) },
    { tab: 'memory', label: 'Memory', value: memory(c) },
    { tab: 'guards', label: 'Guards', value: summary(c.guards) },
    { tab: 'authority', label: 'Authority', value: ASK[c.authority.defaultApproval] },
  ];
}
