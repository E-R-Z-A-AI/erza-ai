import { describe, expect, it } from 'vitest';
import type { SessionEvent, SessionRecord } from '../../contracts/sessions.ts';
import { cardChecker } from '../../server/src/features/agile/card-checker.ts';
import { checkDoneWhen } from '../../server/src/features/workflows/agent/done-when.ts';
import type { StepRequest } from '../../server/src/features/workflows/engine/port.ts';

const ev = (seq: number, body: Record<string, unknown>) => ({ seq, at: 'x', turn: 1, ...body }) as unknown as SessionEvent;
const record = {
  id: 's', projectId: 'p', profileId: 'checker', turn: 1,
  events: [
    ev(1, { kind: 'prompt', text: 'Fix it. API_KEY=sk-secret-123' }),
    ev(2, { kind: 'tool', phase: 'call', tool: 'Write', summary: 'write src/a.ts with SECRET_FILE_CONTENT', paths: ['src/a.ts'] }),
    ev(3, { kind: 'text', text: '// a comment that must not reach the checker' }),
    ev(4, { kind: 'result', ok: true, subtype: 'success', text: 'The final report.' }),
  ],
} as unknown as SessionRecord;

describe('the card checker', () => {
  it('hands the checker the requirement line and the final report only (AC-6)', async () => {
    let prompt = '';
    const req = { runId: '', nodeId: 'n', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'agent', projectId: 'p', signal: new AbortController().signal, emit: () => {} } as unknown as StepRequest;
    const model = (async (r: { prompt: string }) => { prompt = r.prompt; return { text: '{"met":true}', costUsd: 0.01 }; }) as never;
    const checker = cardChecker({
      session: () => record,
      verdict: (c) => checkDoneWhen({ doneWhen: c.doneWhen, output: c.output, req, deps: { model, gate: async () => null, profileId: c.profileId, prompt: 'CHECK', maxUsd: 0.05, timeoutMs: 1_000, outputChars: 1_000 } }),
    });
    const verdict = await checker.check({ cardId: 'k', sessionIds: ['s'], doneWhen: 'it rounds', signal: new AbortController().signal });
    expect(verdict).toMatchObject({ result: 'met', costUsd: 0.01 });
    expect(prompt).toBe('CHECK\n\nRequirement: it rounds\n\n<<<OUTPUT\nThe final report.\nOUTPUT>>>');
    for (const leaked of ['sk-secret-123', 'SECRET_FILE_CONTENT', 'a comment that must not']) expect(prompt).not.toContain(leaked);
  });

  it('is unchecked when the session is gone', async () => {
    const checker = cardChecker({ session: () => undefined, verdict: async () => { throw new Error('not called'); } });
    expect((await checker.check({ cardId: 'k', sessionIds: ['x'], doneWhen: 'x', signal: new AbortController().signal })).result).toBe('unchecked');
  });

  it('judges the reports of every session together', async () => {
    let output = '';
    const records: Record<string, SessionRecord> = {
      a: { ...record, id: 'a', events: [ev(1, { kind: 'result', ok: true, subtype: 'success', text: 'Built the rounding.' })] } as unknown as SessionRecord,
      b: { ...record, id: 'b', events: [ev(1, { kind: 'result', ok: true, subtype: 'success', text: 'Review: looks fine.' })] } as unknown as SessionRecord,
    };
    const checker = cardChecker({ session: (id) => records[id], verdict: async (c) => { output = c.output; return { result: 'met', reason: 'ok', costUsd: null }; } });
    await checker.check({ cardId: 'k', sessionIds: ['a', 'b'], doneWhen: 'it rounds', signal: new AbortController().signal });
    expect(output).toContain('Built the rounding.');
    expect(output).toContain('Review: looks fine.');
  });
});
