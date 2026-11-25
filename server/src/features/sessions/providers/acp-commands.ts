import { record, text, type Loose } from './stdio-rpc.ts';

export const ACP_COMPACT_NAME = 'compact';

export interface AcpCommandLimits { max: number; nameChars: number }

const HELD_SESSIONS = 4;

// An agent lists the slash commands it takes per session; each list replaces the one before.
// Lists are held until the session id is known and any replay is over, then only the session's own latest is kept.
export function acpCommandTracker(report: (names: string[]) => void, limits: AcpCommandLimits) {
  let session = '';
  let live = false;
  const held = new Map<string, string[]>();
  const apply = (names: string[]) => report(names);
  return {
    see(params: Loose): void {
      const u = record(params.update);
      if (u.sessionUpdate !== 'available_commands_update') return;
      const names = (Array.isArray(u.availableCommands) ? u.availableCommands : []).map((c) => text(record(c).name)).filter((n) => n && n.length <= limits.nameChars).slice(0, limits.max);
      const id = text(params.sessionId);
      if (live) { if (id === session) apply(names); return; }
      held.delete(id);
      held.set(id, names);
      if (held.size > HELD_SESSIONS) held.delete(held.keys().next().value as string);
    },
    start(sessionId: string): void {
      session = sessionId;
      live = true;
      const mine = held.get(sessionId);
      held.clear();
      if (mine) apply(mine);
    },
  };
}
