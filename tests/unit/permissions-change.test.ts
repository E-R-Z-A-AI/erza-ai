import { describe, expect, it } from 'vitest';
import { DATA_GUARD_WARN_WARNING, DECIDED_BY, TIER_WARNING, type SessionEvent } from '../../contracts/api.ts';
import { inferRef } from '../../server/src/features/sessions/permissions/old-events.ts';
import { smallestChange } from '../../server/src/features/sessions/permissions/smallest-change.ts';

const ctx = { projectId: 'p1' };

describe('smallestChange (AC-5, AC-6)', () => {
  it('offers nothing for the floor, a timeout, an error, an allow-logged decision or a rule', () => {
    for (const layer of ['floor', 'timeout', 'error', 'policy', 'rule'] as const) expect(smallestChange({ layer, fact: 'x' }, ctx)).toBeNull();
  });

  it('never offers a change a higher layer would still refuse', () => {
    expect(smallestChange({ layer: 'persona', tier: 'write', fact: 'x' }, { ...ctx, higherRefusal: 'floor' })).toBeNull();
    expect(smallestChange({ layer: 'persona', tier: 'write', fact: 'x' }, ctx)).not.toBeNull();
  });

  it('carries the setting screen warning for a risky loosening, read from the shared constant', () => {
    expect(smallestChange({ layer: 'persona', tier: 'shell', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosensRisky', warning: TIER_WARNING.shell });
    expect(smallestChange({ layer: 'persona', tier: 'external', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosensRisky', warning: TIER_WARNING.external });
    expect(smallestChange({ layer: 'dataGuard', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosensRisky', warning: DATA_GUARD_WARN_WARNING });
  });

  it('marks the plain loosenings and the no-risk ones', () => {
    expect(smallestChange({ layer: 'persona', tier: 'write', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosens' });
    expect(smallestChange({ layer: 'persona', tier: 'write', fact: 'x' }, ctx)?.warning).toBeUndefined();
    expect(smallestChange({ layer: 'teamScope', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosens' });
    expect(smallestChange({ layer: 'mcp', fact: 'x' }, ctx)).toMatchObject({ risk: 'loosens' });
    expect(smallestChange({ layer: 'unattended', fact: 'x' }, ctx)).toMatchObject({ risk: 'none' });
  });

  it('answers every layer without throwing', () => {
    for (const layer of DECIDED_BY) expect(() => smallestChange({ layer, fact: 'x' }, ctx)).not.toThrow();
  });
});

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const old = (over: Partial<Approval>): Approval => ({ kind: 'approval', approvalId: 'a', tool: 'Bash', summary: 'x', state: 'denied', seq: 1, at: '', turn: 1, ...over });

describe('inferRef reads entries from before decisions carried a reference (AC-7)', () => {
  it.each([
    [{ decidedBy: 'floor', reason: 'ERZA never runs this: fork bomb.' }, 'floor'],
    [{ decidedBy: 'floor', reason: "ERZA's data guard stopped this: a secret was read" }, 'dataGuard'],
    [{ decidedBy: 'floor', reason: 'This write is outside the files the lead gave this task (src/**).' }, 'teamScope'],
    [{ decidedBy: 'floor', reason: 'ERZA could not check this call, so it was refused: boom' }, 'error'],
    [{ decidedBy: 'persona', reason: "This session's persona may not use shell tools." }, 'persona'],
    [{ decidedBy: 'policy', reason: 'Denied by your MCP tool policy.' }, 'mcp'],
    [{ decidedBy: 'policy', reason: "This session's persona may not use write tools." }, 'persona'],
    [{ decidedBy: 'policy', reason: 'Allowed by your policy for shell.', state: 'allowed' }, 'policy'],
    [{ decidedBy: 'rule', state: 'allowed' }, 'rule'],
    [{ decidedBy: 'unattended' }, 'unattended'],
    [{ state: 'expired' }, 'timeout'],
  ] as const)('%j is %s', (over, layer) => { expect(inferRef(old(over as Partial<Approval>))?.layer).toBe(layer); });

  it('gives nothing for a person-answered entry and never throws on an empty one', () => {
    expect(inferRef(old({ decidedBy: undefined }))).toBeNull();
    expect(() => inferRef(old({ reason: undefined, tier: undefined }))).not.toThrow();
  });

  it('keeps a reference an entry already has', () => {
    expect(inferRef(old({ decidedBy: 'rule', ref: { layer: 'rule', ruleId: 'r1', fact: 'your rule npm test' } }))?.ruleId).toBe('r1');
  });
});
