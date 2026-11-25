import { describe, expect, it } from 'vitest';
import type { PermissionManifest } from '../../contracts/permissions.ts';
import { approve, record, stored } from '../../server/src/features/workflows/permissions/store.ts';
import { makeApp } from '../support/app.ts';
import { draftOf, quietDefinition } from '../support/workflow-manifest.ts';

const manifest = (): PermissionManifest => ({
  v: 1, connections: [], hosts: ['a\u0000b.example', 'lone\ud800.example'], secrets: ['K\u0000EY'], paths: [], profiles: [], risky: [], inbound: { kind: 'none' } as never,
  code: false, threeWayOff: false, workflows: [], tools: [], untrusted: [], outbound: [], privateData: false, spendCapUsd: null, nodes: {},
});

describe('manifest rows', () => {
  it('store a NUL character and a lone surrogate without breaking the insert', async () => {
    const app = makeApp();
    try {
      const id = await draftOf(app, quietDefinition());
      const db = await app.services.databases.store('structured');
      await record(db, 'v-text', id, manifest());
      await approve(db, { versionId: 'v-text', workflowId: id, hash: 'h', by: 'person:test', widened: ['hosts', 'se\u0000crets' as never] });
      const got = await stored(db, 'v-text');
      expect(got?.manifest.hosts).toEqual(['a\ufffdb.example', 'lone\ufffd.example']);
      expect(got?.manifest.secrets).toEqual(['K\ufffdEY']);
    } finally { await app.services.databases.close(); }
  }, 60_000);
});
