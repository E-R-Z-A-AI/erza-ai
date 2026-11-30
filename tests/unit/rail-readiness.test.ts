import { describe, expect, it } from 'vitest';
import { readinessLook } from '../../web/src/app/readiness.ts';

describe('readinessLook', () => {
  it('reads Agents ready when one agent is, whatever else is missing', () => expect(readinessLook(null, 'ready')).toEqual({ label: 'Agents ready', warn: false }));
  it('warns when no agent can work', () => expect(readinessLook(null, 'none')).toEqual({ label: 'No agent ready', warn: true }));
  it('does not warn about an agent nobody has checked, nor call it ready', () => expect(readinessLook(null, 'unchecked')).toEqual({ label: 'Agent not checked yet', warn: false }));
  it('claims nothing while the answer is loading', () => expect(readinessLook(null, null)).toEqual({ label: 'Checking agents…', warn: false }));
  it('says the bridge is not reachable before anything else', () => expect(readinessLook('timeout', 'ready')).toEqual({ label: 'Bridge not reachable', warn: true }));
});
