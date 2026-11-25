import { useEffect, useState } from 'react';
import { AUTO_AGENT, type AgentChoicesResponse, type AgentProfile, type HealthResponse, type SessionStage } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { clearChatAgent, readChatAgent } from '../../shared/draft.ts';
import { useResource } from '../../shared/useResource.ts';
import type { RuntimeMode } from './RuntimeModeSelect.tsx';
import { autoWanted } from './autoGate.ts';
import { useAutoDecision } from './useAutoDecision.ts';

// The saved new-chat agent and mode, as a picker value; null until health has answered.
function savedDefault(health: HealthResponse | null, profiles: AgentProfile[]): RuntimeMode | null {
  const saved = health?.newChat;
  if (!saved) return null;
  if (saved.agent === AUTO_AGENT) return { provider: '', mode: '', auto: true };
  const providers = health.providers;
  const runtime = providers.find((p) => p.id === saved.agent) ?? (saved.agent ? null : providers[0]);
  if (runtime) return { provider: runtime.id, mode: saved.mode ?? runtime.defaultMode };
  const profile = profiles.find((p) => p.id === saved.agent && p.available);
  if (!profile) return providers[0] ? { provider: providers[0].id, mode: providers[0].defaultMode } : null;
  return { provider: profile.runtime, profileId: profile.id, mode: saved.mode ?? providers.find((p) => p.id === profile.runtime)?.defaultMode ?? '' };
}

// Who a new chat goes to and in which mode: the person's pick, else Auto's pick or the saved default.
export function useAgentChoice({ projectId, prompt, stage, health, profiles, paused = false }: {
  projectId: string; prompt: string; stage: SessionStage | null; health: HealthResponse | null; profiles: AgentProfile[] | null; paused?: boolean;
}) {
  // Read while rendering, which React may repeat before it commits; the hand-over is spent only once this chat is on screen.
  const [chosen, setChosen] = useState<RuntimeMode | null>(readChatAgent);
  useEffect(clearChatAgent, []);
  const choices = useResource<AgentChoicesResponse>('/api/agents/choices');
  const providers = health?.providers ?? [];
  const value = chosen ?? savedDefault(health, profiles ?? []);
  const autoOn = Boolean(value?.auto);
  const typed = prompt.trim() !== '';
  const watch = useAutoDecision(projectId, prompt, stage, autoWanted({ paused, prompt }));
  const [clicked, setClicked] = useState<string | null>(null);
  const routing = autoOn && watch.fresh ? watch.decision?.routing : undefined;
  const needsClick = routing?.needsPerson === 'above-ask-tier' && clicked !== routing.id;
  const auto = autoOn ? { ...watch, idle: !typed, confirm: needsClick && routing ? () => setClicked(routing.id) : null } : { decision: null, error: null, fresh: false };
  const target = autoOn ? auto.decision?.agentId ?? null : value?.profileId ?? value?.provider ?? null;
  const profile = !target || providers.some((p) => p.id === target) ? null : profiles?.find((p) => p.id === target && p.available) ?? null;
  // An agent the person picked is never swapped for another runtime: until it is listed and available, nothing is sent.
  const pickedMissing = !autoOn && Boolean(chosen?.profileId) && profiles !== null && !profile;
  const provider = pickedMissing ? null : providers.find((p) => p.id === (profile?.runtime ?? target)) ?? (profile || autoOn ? null : providers[0] ?? null);
  const modes = (profile ?? provider)?.modes ?? [];
  const asked = value?.mode && modes.some((m) => m.value === value.mode) ? value.mode : '';
  const mode = asked || (provider?.defaultMode ?? providers.find((p) => p.id === profile?.runtime)?.defaultMode ?? modes[0]?.value ?? '');
  // While Auto has not picked a runtime, the mode asked for is judged against every runtime, so a bypass is never missed.
  const dangerous = modes.length > 0
    ? Boolean(modes.find((m) => m.value === mode)?.dangerous)
    : Boolean(value?.mode && providers.some((p) => p.modes.some((m) => m.value === value.mode && m.dangerous)));
  // Until health and the agents have loaded, the agent asked for cannot be told from the first runtime, so nothing is sent.
  const named = chosen ? chosen.profileId : health?.newChat.agent && health.newChat.agent !== AUTO_AGENT && !providers.some((p) => p.id === health.newChat.agent);
  const unknown = health === null || (Boolean(named) && profiles === null);
  // A bypass saved in Settings was confirmed there; one picked here is confirmed when sending.
  const confirmed = dangerous && chosen === null && health?.newChat.dangerous === true && health.newChat.mode === mode;
  return {
    choices: choices.data?.choices ?? null, effortProfiles: choices.data?.effortProfiles ?? [], providers, provider, profile, modes, mode, dangerous, confirmed,
    runtime: provider?.id ?? profile?.runtime ?? null,
    value: value ? { ...value, provider: provider?.id ?? value.provider, mode, ...(profile && !autoOn ? { profileId: profile.id } : {}) } : null,
    auto,
    // Read for every agent, not only Auto: the warning and the MCP suggestion do not depend on who is picked.
    risk: watch.fresh ? watch.decision?.risk ?? [] : [],
    mcpSuggestion: watch.fresh ? watch.decision?.mcp ?? null : null,
    hint: !autoOn && watch.fresh ? watch.decision?.routing ?? null : null,
    decisionId: autoOn && watch.fresh ? watch.decision?.routing?.id ?? null : null,
    ready: !unknown && !pickedMissing && !needsClick && (!autoOn || (auto.fresh && Boolean(auto.decision?.agentId))),

    pickedMissing,
    deciding: autoOn && typed && !unknown && !needsClick && !(auto.fresh && auto.decision) && !auto.error,
    fallback: chosen === null ? health?.newChat.fallback ?? null : null,
    choose: setChosen,
    test: async (id: string) => { await api(`/api/agents/profiles/${encodeURIComponent(id)}/probe`, { method: 'POST' }); await choices.reload(); },
  };
}
