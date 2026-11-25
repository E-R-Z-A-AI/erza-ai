import { describe, expect, it } from 'vitest';
import type { PermissionManifest } from '../../contracts/permissions.ts';
import { diffManifests, EMPTY_MANIFEST } from '../../server/src/features/workflows/permissions/diff.ts';

const base = (over: Partial<PermissionManifest> = {}): PermissionManifest => ({ ...EMPTY_MANIFEST, ...over });
const widened = (before: PermissionManifest | null, after: PermissionManifest) => diffManifests(before, after).widened;

describe('manifest diff', () => {
  it('a new element of any set widens', () => {
    expect(widened(base(), base({ hosts: ['a.com'] }))).toEqual(['hosts']);
    expect(widened(base(), base({ secrets: ['K'], paths: ['src'], profiles: ['p'], workflows: ['w'] }))).toEqual(['secrets', 'paths', 'profiles', 'workflows']);
    expect(widened(base({ hosts: ['a.com'] }), base({ hosts: ['a.com', 'b.com'] }))).toEqual(['hosts']);
    expect(widened(base(), base({ risky: [{ nodeId: 'n', risk: 'send' }] }))).toEqual(['risky']);
    expect(widened(base(), base({ tools: [{ nodeId: 'n', key: 'mcp:a/b' }] }))).toEqual(['tools']);
  });

  it('a new scope on a known connection widens, and the diff names only the new scope', () => {
    const d = diffManifests(base({ connections: [{ connectionId: 'c', scopes: ['read'] }] }), base({ connections: [{ connectionId: 'c', scopes: ['read', 'write'] }] }));
    expect(d.widened).toEqual(['connections']);
    expect(d.added.connections).toEqual([{ connectionId: 'c', scopes: ['write'] }]);
  });

  it('inbound, code and private data widen only one way', () => {
    expect(widened(base(), base({ inbound: 'token', code: true, privateData: true }))).toEqual(['inbound', 'code', 'privateData']);
    expect(widened(base({ inbound: 'token', code: true, privateData: true }), base())).toEqual([]);
  });

  it('a larger spend cap, or a cap removed, widens; a smaller one does not', () => {
    expect(widened(base({ spendCapUsd: 2 }), base({ spendCapUsd: 3 }))).toEqual(['spendCapUsd']);
    expect(widened(base({ spendCapUsd: 2 }), base({ spendCapUsd: null }))).toEqual(['spendCapUsd']);
    expect(widened(base({ spendCapUsd: 2 }), base({ spendCapUsd: 1 }))).toEqual([]);
  });

  it('narrowing and equality never widen', () => {
    const wide = base({ hosts: ['a.com', 'b.com'], secrets: ['K'] });
    expect(widened(wide, base({ hosts: ['a.com'] }))).toEqual([]);
    expect(widened(wide, wide)).toEqual([]);
  });

  it('no baseline compares against the empty manifest', () => {
    const m = base({ hosts: ['a.com'] });
    expect(diffManifests(null, m)).toEqual(diffManifests(EMPTY_MANIFEST, m));
    expect(widened(null, base())).toEqual([]);
  });

  it('with the three-way rule off in the baseline, a new outbound or untrusted node widens', () => {
    expect(widened(base({ threeWayOff: true }), base({ threeWayOff: true, outbound: ['n'] }))).toEqual(['outbound']);
    expect(widened(base(), base({ outbound: ['n'] }))).toEqual([]);
  });
});
