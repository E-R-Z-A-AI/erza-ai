import { describe, expect, it } from 'vitest';
import { explainPolicy, preferenceOf, resolvePolicy, type PolicyLayer } from '../../server/src/features/access/index.ts';
import { reachOf } from '../../server/src/features/projects/index.ts';

describe('preferenceOf', () => {
  const none = { level: 'personal' as const, value: undefined };
  it.each([
    ['built in only', [none], 5, { value: 5, from: 'default' }],
    ['personal set', [{ level: 'personal', value: 10 }], 5, { value: 10, from: 'personal' }],
    ['project over personal', [{ level: 'project', value: 20 }, { level: 'personal', value: 10 }], 5, { value: 20, from: 'project' }],
    ['reset to personal', [{ level: 'project', value: undefined }, { level: 'personal', value: 10 }], 5, { value: 10, from: 'personal' }],
    ['locked at company', [{ level: 'project', value: 20 }, { level: 'company', value: 1, locked: true }], 5, { value: 1, from: 'company', lockedBy: 'company' }],
    ['locked at personal beats project', [{ level: 'project', value: 20 }, { level: 'personal', value: 3, locked: true }], 5, { value: 3, from: 'personal', lockedBy: 'personal' }],
    ['widest lock wins', [{ level: 'personal', value: 3, locked: true }, { level: 'company', value: 1, locked: true }], 5, { value: 1, from: 'company', lockedBy: 'company' }],
  ] as const)('%s', (_n, layers, builtIn, expected) => {
    expect(preferenceOf([...layers] as never, builtIn)).toEqual(expected);
  });
});

describe('explainPolicy', () => {
  const layers: PolicyLayer[] = [
    { level: 'settings', policy: { monthlyUsdCap: 50, dataGuard: { on: false, mode: 'warn' } } },
    { level: 'scope', policy: { allowedModels: ['a', 'b'] } },
    { level: 'project', policy: { monthlyUsdCap: 20, allowedModels: ['a'], dataGuard: { on: true } } },
  ];
  it('returns the resolved policy and the levels that tightened each key', () => {
    const { policy, from } = explainPolicy(layers);
    expect(policy).toEqual(resolvePolicy(layers));
    expect(from.monthlyUsdCap).toEqual(['personal', 'project']);
    expect(from.allowedModels).toEqual(['personal', 'project']);
    expect(from.dataGuard).toEqual(['project']);
    expect(from.egressHosts).toEqual([]);
  });
  it('matches resolvePolicy over generated layers', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const levels = ['settings', 'organisation', 'scope', 'project', 'persona'] as const;
    for (let i = 0; i < 200; i++) {
      const gen: PolicyLayer[] = levels.filter(() => rnd() < 0.7).map((level) => ({ level, policy: { ...(rnd() < 0.5 ? { monthlyUsdCap: Math.floor(rnd() * 100) } : {}), ...(rnd() < 0.5 ? { allowedModels: ['a', 'b', 'c'].filter(() => rnd() < 0.6) } : {}), ...(rnd() < 0.3 ? { locked: ['monthlyUsdCap' as const] } : {}) } }));
      expect(explainPolicy(gen).policy).toEqual(resolvePolicy(gen));
    }
  });
});

describe('reachOf', () => {
  const personal = { id: 'p0', personal: true as const };
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('a project reaches itself only', () => expect(reachOf({ id: 'a' }, () => list, () => false)).toEqual({ own: 'a', projects: ['a'] }));
  it('the personal space reaches every project not held back', () => expect(reachOf(personal, () => [personal, ...list], (id) => id === 'b')).toEqual({ own: null, projects: ['a', 'c'] }));
  it('an unknown project throws', () => expect(() => reachOf(undefined, () => list, () => false)).toThrow());
});
