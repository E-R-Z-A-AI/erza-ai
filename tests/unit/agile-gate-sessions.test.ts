import { describe, expect, it } from 'vitest';
import { GateService } from '../../server/src/features/agile/gate.ts';

describe('the gate over every session of a card', () => {
  it('stops on a security refusal in an earlier session even when the last one was clean', async () => {
    const card = { id: 'c', kind: 'card', nonCode: false, doneWhen: null, criteria: [], sessionIds: ['builder', 'reviewer'] };
    const gate = new GateService({
      reader: { gateInputs: async () => ({ card, sessionId: 'reviewer', checker: null }) } as never,
      config: { agileRequireChecker: false }, checker: { check: async () => { throw new Error('not called'); } },
      evidence: async () => null,
      guardStops: (id) => (id === 'builder' ? ['A security rule refused Write.'] : []),
    });
    const built = await gate.build('p', 'c');
    expect(built.state).toBe('blocked');
    expect(built.reasons).toEqual([expect.objectContaining({ code: 'guard-stop', overridable: false })]);
  });
});
