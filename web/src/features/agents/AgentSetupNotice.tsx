import { Cpu, Download, Settings } from 'lucide-react';
import type { HealthResponse } from '../../../../contracts/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { installed, noAgentReady } from './agentStatus.ts';
import { useAgentProfiles } from './ProfileSelect.tsx';

export const useNoAgentReady = (health: HealthResponse | null): boolean => noAgentReady(useAgentProfiles().profiles, health) === true;

// Setup's Agents step; by address, since setup itself builds on this feature.
export const openAgentSetup = (): void => { window.location.hash = '#/setup/agents'; };

const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function AgentSetupNotice({ health, onGo }: { health: HealthResponse; onGo: (view: string) => void }) {
  const absent = health.providers.filter((p) => !installed(health, p.id)).map((p) => p.name);
  return (
    <Notice tone="warn" title="No agent is ready"
      action={<span className="flex flex-wrap gap-2 self-start"><Button tone="primary" icon={Download} onClick={openAgentSetup}>Get one in setup</Button><Button icon={Settings} onClick={() => onGo('settings')}>Locate one in Settings</Button><Button icon={Cpu} onClick={() => onGo('models')}>Use a model instead</Button></span>}>
      {absent.length ? `${list(absent)} ${absent.length === 1 ? 'is' : 'are'} not installed here, and no other agent is ready. ` : 'No agent here is ready to work. '}
      Setup downloads one from its official source after you confirm and signs you in, or tell Settings where yours is. Models adds an online or local model.
    </Notice>
  );
}
