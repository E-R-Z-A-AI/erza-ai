import { describe, expect, it } from 'vitest';
import { acpCommandTracker } from '../../server/src/features/sessions/providers/acp-commands.ts';

const update = (sessionId: string, names: string[]) => ({ sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: names.map((name) => ({ name, description: name })) } });
const LIMITS = { max: 3, nameChars: 8 };
const make = () => { const seen: string[][] = []; return { seen, track: acpCommandTracker((n) => seen.push(n), LIMITS) }; };

describe('advertised ACP commands', () => {
  it('each update replaces the list, and another session\'s update or another kind of update is ignored', () => {
    const { seen, track } = make();
    track.start('s1');
    track.see(update('s1', ['compact', 'plan']));
    track.see(update('s1', ['plan']));
    track.see(update('other', ['compact']));
    track.see({ sessionId: 's1', update: { sessionUpdate: 'plan', entries: [] } });
    track.see(update('s1', []));
    expect(seen).toEqual([['compact', 'plan'], ['plan'], []]);
  });

  it('holds updates until the session is known, then applies only that session\'s latest', () => {
    const { seen, track } = make();
    track.see(update('replayed', ['compact']));
    track.see(update('s1', ['old']));
    track.see(update('s1', ['plan']));
    expect(seen).toEqual([]);
    track.start('s1');
    expect(seen).toEqual([['plan']]);
  });

  it('drops what only a foreign session announced', () => {
    const { seen, track } = make();
    track.see(update('replayed', ['compact']));
    track.start('s1');
    expect(seen).toEqual([]);
  });

  it('caps the number of names and drops names that are too long', () => {
    const { seen, track } = make();
    track.start('s1');
    track.see(update('s1', ['a', 'b', 'waytoolongname', 'c', 'd']));
    expect(seen).toEqual([['a', 'b', 'c']]);
  });
});
