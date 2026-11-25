import { describe, expect, it } from 'vitest';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { SessionError } from '../../server/src/features/sessions/session-error.ts';

const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
const stepWith = (create: () => unknown, slotWaitMs: number) => sessionStep({
  labelChars: 120, pollMs: 10, slotWaitMs,
  spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
  sessions: { create: create as never, get: () => record as never, cancel: () => true as never },
  projects: { get: () => ({ id: 'proj' }) as never },
  personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: [] }, text: 't', profileId: 'claude' }) },
});
const req = () => ({ projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'n', attended: true, onHandle: () => {}, signal: new AbortController().signal }) as never;
const full = () => new SessionError('4 sessions are already running; wait for one to finish or cancel it.', 429);

describe('a persona step past the session limit', () => {
  it('AC-13: waits and starts when a slot frees', async () => {
    let tries = 0;
    const out = await stepWith(() => { tries += 1; if (tries < 4) throw full(); return record; }, 5_000)(req());
    expect(out.text).toBe('done');
    expect(tries).toBe(4);
  });

  it('AC-13: after the slot wait it fails with the reason', async () => {
    const began = Date.now();
    await expect(stepWith(() => { throw full(); }, 200)(req())).rejects.toThrow(/No session slot came free within 0 seconds \(ACC_WORKFLOW_SESSION_SLOT_WAIT_MS\): 4 sessions are already running/);
    expect(Date.now() - began).toBeGreaterThanOrEqual(190);
  });

  it('any other refusal to start fails at once', async () => {
    let tries = 0;
    await expect(stepWith(() => { tries += 1; throw new SessionError('Over budget.', 402); }, 5_000)(req())).rejects.toThrow('Over budget.');
    expect(tries).toBe(1);
  });
});
