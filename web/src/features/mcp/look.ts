import { CircleDashed, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { McpConnection, McpPinState } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import { lookOf, STATUS, type StateLook } from '../../shared/status.ts';

export const BUILTIN = 'ERZA tools (built in)';

const HEALTH: Record<string, StateLook> = {
  connected: { ...STATUS.verified, label: 'Connected' },
  failed: STATUS.failed,
  'needs-auth': { ...STATUS.warning, label: 'Needs sign-in' },
  untested: STATUS['not-tested'],
};
const REVIEW: StateLook = { ...STATUS.warning, label: 'Review first', hint: 'Defined by the repository, not by you' };
export const PIN: Record<McpPinState, StateLook> = {
  approved: { label: 'Approved', tone: 'ok', icon: ShieldCheck, hint: 'Its tools are the ones you approved' },
  changed: { label: 'Changed', tone: 'bad', icon: ShieldAlert, hint: 'Its tools changed since you approved them; chats do not get it until you approve again' },
  unpinned: { label: 'Not approved yet', tone: 'warn', icon: ShieldQuestion },
  'not-checked': { label: 'Not checked', tone: 'neutral', icon: CircleDashed, hint: 'Test it to compare its tools with what you approved' },
};

export function connectionLook(c: McpConnection, pin?: McpPinState): StateLook {
  if (c.needsTrust) return REVIEW;
  if (pin === 'changed') return PIN.changed;
  return lookOf(HEALTH, c.health.state);
}

const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

// Built only from what the connection itself reports, so it never claims more than is known.
export function connectionSummary(c: McpConnection): string {
  if (c.origins.includes(BUILTIN)) return "ERZA's own tools: lets a chat search this project's files, transcribe recordings, read scans and recall your memory.";
  if (c.health.state === 'connected') {
    const tools = c.health.tools;
    if (!tools.length) return 'It answers, but offers agents no tools.';
    return `Gives agents ${plural(tools.length, 'tool')}: ${tools.slice(0, 3).map((t) => t.name).join(', ')}${tools.length > 3 ? ', and more' : ''}.`;
  }
  return c.transport === 'stdio'
    ? `A program on this computer named ${c.name}. Test it to see what it lets agents do.`
    : `A server at ${host(c.target)}. Test it to see what it lets agents do.`;
}

export function testNote(c: McpConnection): string {
  return c.transport === 'stdio' ? 'Starts it, reads its tool list, then stops it. No tool is called.' : 'Asks the server for its tool list. No tool is called.';
}
