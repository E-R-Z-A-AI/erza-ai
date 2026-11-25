import { isActiveSession, type EvidenceVerdict, type SessionEvent, type SessionStatus } from '../../../../contracts/api.ts';
import { commandsCheck } from './checks.ts';
import { shellCommands } from './commands.ts';

// Commands only: reading the diff needs git, too slow for a summary over many sessions.
export const commandVerdict = (events: SessionEvent[]): EvidenceVerdict => commandsCheck(shellCommands(events)).verdict;

// Cancelled and interrupted runs are left out: the person or a restart stopped them, not the work.
export const wentWrong = (status: SessionStatus, commands: EvidenceVerdict): boolean => status === 'failed' || status === 'limited' || (commands === 'block' && !isActiveSession(status) && status !== 'cancelled' && status !== 'interrupted');
