import { describe, expect, it } from 'vitest';
import type { RuntimeStepHandle } from '../../server/src/features/workflows/engine/port.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';

describe('a step whose first session fails and is retried on another agent', () => {
  it('links the retry session to the card and keeps the replaced session in the handle', async () => {
    const first = { id: 's1', status: 'failed', turn: 1, events: [{ kind: 'result', turn: 1, ok: false, text: 'quota' }], costUsd: 0 };
    const second = { id: 's2', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }, { kind: 'result', turn: 1, ok: true, costUsd: 0.2 }], costUsd: 0 };
    const made = [first, second];
    const linked: string[] = [];
    const handles: RuntimeStepHandle[] = [];
    const run = sessionStep({
      labelChars: 120, pollMs: 1,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: (() => made.shift()) as never, get: ((id: string) => (id === 's1' ? first : second)) as never, cancel: (() => true) as never },
      projects: { get: () => ({ id: 'proj', path: '.' }) as never },
      personas: { open: async () => ({ session: { id: 'p', name: 'Builder', denies: [] }, text: 'build', profileId: 'a' }) as never },
      retry: async () => ({ profileId: 'b', routing: {} as never }),
      working: async (_p, _c, sessionId) => { linked.push(sessionId); },
    });
    const out = await run({ projectId: 'proj', personaId: 'p', prompt: 'go', nodeId: 'build', runId: 'r', item: { index: 0, label: 'P-1', parallel: false, cardId: 'c1' }, onHandle: (h: RuntimeStepHandle) => { handles.push(h); }, signal: new AbortController().signal } as never);
    expect(out.text).toBe('done');
    expect(linked).toEqual(['s1', 's2']);
    expect(handles.at(-1)).toMatchObject({ sessionId: 's2', earlier: ['s1'] });
  });
});
