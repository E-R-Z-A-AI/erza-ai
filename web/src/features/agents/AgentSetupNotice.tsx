import { Cpu, Download, Settings } from 'lucide-react';
import type { HealthResponse } from '../../../../contracts/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { agentsState, type AgentsState } from './agentStatus.ts';
import { useAgentProfiles } from './ProfileSelect.tsx';

export const useAgentsState = (health: HealthResponse | null): AgentsState | null => agentsState(useAgentProfiles().profiles, health);
export const useNoAgentReady = (health: HealthResponse | null): boolean => useAgentsState(health) === 'none';

// Setup's Agents step; by address, since setup itself builds on this feature.
export const openAgentSetup = (): void => { window.location.hash = '#/setup/agents'; };

export function AgentSetupNotice({ onGo }: { onGo: (view: string) => void }) {
  return (
    <Notice tone="warn" title="No agent is ready"
      action={<span className="flex flex-wrap gap-2 self-start"><Button tone="primary" icon={Download} onClick={openAgentSetup}>Get one in setup</Button><Button icon={Settings} onClick={() => onGo('settings')}>Locate one in Settings</Button><Button icon={Cpu} onClick={() => onGo('models')}>Use a model instead</Button></span>}>
      ERZA works through an AI agent, and none is ready on this computer. Setup can get one and sign you in.
    </Notice>
  );
}
