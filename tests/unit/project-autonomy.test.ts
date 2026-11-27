import { describe, expect, it } from 'vitest';
import { decideRequest, type RequestFacts } from '../../server/src/features/sessions/policy.ts';

const flagged = { reason: 'deletes files outside the project' } as NonNullable<RequestFacts['danger']>;
const never = { reason: 'reads your keys', refuse: true } as NonNullable<RequestFacts['danger']>;
const facts = (over: Partial<RequestFacts> = {}): RequestFacts => ({ tool: 'Bash', tier: 'shell', command: 'npm test', danger: null, unattended: false, servers: [], policy: undefined, rule: () => null, offer: undefined, granted: () => false, ...over });

describe('a project that runs automatically', () => {
  it('passes reads, writes, commands and network without asking, attended or not', () => {
    for (const tier of ['read', 'write', 'shell', 'network'] as const) {
      expect(decideRequest(facts({ tier, auto: true }))).toMatchObject({ allow: true, decidedBy: 'policy' });
      expect(decideRequest(facts({ tier, auto: true, unattended: true }))).toMatchObject({ allow: true });
    }
    expect(decideRequest(facts())).toBeNull();
  });

  it('still asks for a dangerous command, an unknown tool and a question, and refuses what is never allowed', () => {
    expect(decideRequest(facts({ auto: true, command: 'rm -rf ../x', danger: flagged }))).toBeNull();
    expect(decideRequest(facts({ auto: true, command: 'cat ~/.ssh/id_rsa', danger: never }))).toMatchObject({ allow: false, decidedBy: 'floor' });
    expect(decideRequest(facts({ auto: true, tier: 'external', tool: 'mcp__x__y' }))).toBeNull();
    expect(decideRequest(facts({ auto: true, tool: 'AskUserQuestion', tier: 'read' }))).toBeNull();
    expect(decideRequest(facts({ auto: true, mustAsk: true }))).toBeNull();
  });

  it('in an unattended run that is not isolated nothing changes: the request is refused', () => {
    expect(decideRequest(facts({ auto: false, unattended: true }))).toMatchObject({ allow: false, decidedBy: 'unattended' });
  });
});
