import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { CliSessions, Ladder, LadderState, sessionAnswer } from '../../server/src/features/ladder/index.ts';
import { parseEdits } from '../../server/src/features/kit-numbers/envelope.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';

const record = (status: string, events: unknown[]): SessionRecord => ({ status, events } as unknown as SessionRecord);
const envelope = '{"edits":[{"path":"README.md","search":"a","replace":"b"}]}';

describe('the cli rung answer', () => {
  it('takes the envelope strictly from the final result text, and the cost the session reported', () => {
    const answer = sessionAnswer(record('completed', [{ kind: 'text', text: 'thinking' }, { kind: 'result', ok: true, subtype: 'success', text: `\`\`\`json\n${envelope}\n\`\`\``, costUsd: 0.12 }]));
    expect(answer.costUsd).toBe(0.12);
    expect(parseEdits(answer.text, 'README.md')).toEqual({ edits: [{ path: 'README.md', search: 'a', replace: 'b' }] });
  });

  it('refuses prose, and an edit to another file', () => {
    expect(parseEdits('Here is my plan: change the README.', 'README.md')).toMatchObject({ code: 'invalid-envelope' });
    expect(parseEdits(envelope, 'docs/other.md')).toMatchObject({ code: 'path-not-allowed' });
  });

  it('falls back to the last text event and reports no cost when the result has none', () => {
    expect(sessionAnswer(record('completed', [{ kind: 'text', text: 'one' }, { kind: 'text', text: envelope }, { kind: 'result', ok: true, subtype: 'success' }]))).toEqual({ text: envelope, costUsd: null });
  });

  it.each([['cancelled', [{ kind: 'result', ok: false, subtype: 'cancelled' }]], ['failed', []], ['limited', [{ kind: 'result', ok: false, subtype: 'error_max_turns' }]]])('is an error when the session ended %s', (status, events) => {
    expect(() => sessionAnswer(record(status, events))).toThrow(/without an answer/);
  });
});

describe('when the cli rung is skipped', () => {
  const config = loadConfig({ ACC_DATA_DIR: tempDir('cli-rung'), ACC_LADDER_CLI_RUNTIME: 'claude' });
  const sessions = (study: unknown) => ({ create: () => { throw new Error('must not start'); }, cancel: () => true, onTurnSettled: () => {}, descriptor: () => (study ? { study } : null) });
  const gate = (project: unknown, study: unknown = { mode: 'plan' }) => new CliSessions(config, sessions(study) as never, () => project as never).gate('p');

  it('never runs in study mode', () => {
    expect(gate({ id: 'p', study: true })).toMatchObject({ code: 'study-mode' });
  });

  it('skips an unknown project and a missing runtime', () => {
    expect(gate(undefined)).toMatchObject({ code: 'no-project' });
    expect(gate({ id: 'p' }, null)).toMatchObject({ code: 'runtime-missing' });
  });

  it('is open for a project that is not in study mode', () => {
    expect(gate({ id: 'p' })).toHaveProperty('run');
  });

  it('is counted as skipped with its reason in the ladder report', async () => {
    const dir = tempDir('cli-ladder');
    const state = new LadderState(new Store(dir));
    const ladder = new Ladder(loadConfig({ ACC_DATA_DIR: dir, ACC_LADDER_DOC_DRAFT: 'cli' }), state, () => {}, { local: () => null, api: () => null, cli: () => ({ code: 'study-mode', reason: 'study' }) });
    const out = await ladder.climb('doc-draft', async () => ({ kind: 'accepted', value: 'x' }), 'p');
    expect(out).toMatchObject({ value: null, why: 'study' });
    expect(state.rungs()[0]).toMatchObject({ rung: 'cli', attempts: 0, skipped: { 'study-mode': 1 } });
  });
});
