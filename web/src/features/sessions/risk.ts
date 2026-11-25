import { Eye, FilePen, Globe, Plug, Terminal } from 'lucide-react';
import type { RiskTier } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

const HINT = 'Assigned by ERZA from the tool name; nothing the agent says can lower it';

// What the agent wants, in words, for a request still waiting.
export const WANTS: Record<RiskTier, string> = { read: 'read files', write: 'change files', shell: 'run a command', network: 'use the network', external: 'use an outside tool' };

export const RISK: Record<RiskTier, StateLook> = {
  read: { label: 'Reads files', tone: 'neutral', icon: Eye, hint: HINT },
  write: { label: 'Changes files', tone: 'warn', icon: FilePen, hint: HINT },
  shell: { label: 'Runs commands', tone: 'warn', icon: Terminal, hint: HINT },
  network: { label: 'Uses the network', tone: 'warn', icon: Globe, hint: HINT },
  external: { label: 'External or unknown tool', tone: 'bad', icon: Plug, hint: HINT },
};
