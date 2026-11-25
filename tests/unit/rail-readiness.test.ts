import { describe, expect, it } from 'vitest';
import { readinessLabel } from '../../web/src/app/readiness.ts';

describe('readinessLabel', () => {
  it('reads Agents ready when nothing is missing', () => expect(readinessLabel(null, false, 0, 0)).toBe('Agents ready'));
  it('says no agent is ready before counting what is missing', () => expect(readinessLabel(null, true, 2, 1)).toBe('No agent ready'));
  it('counts runtimes not installed, singular and plural', () => {
    expect(readinessLabel(null, false, 1, 2)).toBe('1 agent not installed');
    expect(readinessLabel(null, false, 3, 0)).toBe('3 agents not installed');
  });
  it('names missing tools when every agent is found', () => expect(readinessLabel(null, false, 0, 1)).toBe('1 tool missing'));
  it('says the bridge is not reachable before anything else', () => expect(readinessLabel('timeout', true, 2, 1)).toBe('Bridge not reachable'));
});
