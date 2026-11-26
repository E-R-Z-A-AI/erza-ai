import { describe, expect, it } from 'vitest';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';

type Event = { kind: string; turn: number; text?: string; ok?: boolean };

function world(answerOnTurn: number | null, answerNudges: number) {
  const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'result', turn: 1, ok: true }] as Event[], costUsd: 0 };
  const asked: string[] = [];
  const sessions = {
    create: (() => record) as never,
    get: (() => record) as never,
    cancel: (() => true) as never,
    continue: ((_id: string, prompt: string) => {
      asked.push(prompt);
      record.turn += 1;
      record.events.push({ kind: 'result', turn: record.turn, ok: true });
      if (record.turn === answerOnTurn) record.events.push({ kind: 'text', turn: record.turn, text: 'the plan' });
      return record;
    }) as never,
  };
  const run = sessionStep({
    labelChars: 120, pollMs: 1, answerNudges,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions, projects: { get: () => ({ id: 'proj', path: '.' }) as never },
    personas: { open: async () => ({ session: { id: 'p', name: 'Planner', denies: [] }, text: 'plan it', profileId: 'agy' }) as never },
  });
  const step = () => run({ projectId: 'proj', personaId: 'p', prompt: 'go', nodeId: 'plan', runId: 'r', onHandle: () => {}, signal: new AbortController().signal } as never);
  return { step, asked };
}

describe('a step whose session ends a turn with no answer', () => {
  it('asks again and takes the answer of the next turn', async () => {
    const w = world(2, 2);
    await expect(w.step()).resolves.toMatchObject({ text: 'the plan' });
    expect(w.asked).toHaveLength(1);
  });

  it('fails once the extra turns are used up', async () => {
    const w = world(null, 2);
    await expect(w.step()).rejects.toThrow(/without an answer/);
    expect(w.asked).toHaveLength(2);
  });

  it('fails at once when the setting is 0', async () => {
    const w = world(2, 0);
    await expect(w.step()).rejects.toThrow(/without an answer/);
    expect(w.asked).toHaveLength(0);
  });
});

describe('a step whose session fails with only a failed result', () => {
  it("names the provider's reason, such as a used-up quota", async () => {
    const failing = { id: 's1', status: 'failed', turn: 1, events: [{ kind: 'result', turn: 1, ok: false, text: 'Individual quota reached.' }], costUsd: 0 };
    const run = sessionStep({
      labelChars: 120, pollMs: 1, answerNudges: 0,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: (() => failing) as never, get: (() => failing) as never, cancel: (() => true) as never },
      projects: { get: () => ({ id: 'proj', path: '.' }) as never },
      personas: { open: async () => ({ session: { id: 'p', name: 'Planner', denies: [] }, text: 'plan it', profileId: 'agy' }) as never },
    });
    await expect(run({ projectId: 'proj', personaId: 'p', prompt: 'go', nodeId: 'plan', runId: 'r', onHandle: () => {}, signal: new AbortController().signal } as never)).rejects.toThrow('The session failed: Individual quota reached.');
  });
});
