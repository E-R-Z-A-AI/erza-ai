import { describe, expect, it } from 'vitest';
import { celLanguage, Manifests, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { SYSTEM_SCOPE } from '../../server/src/features/workflows/store.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { httpDefinition } from '../support/workflow-manifest.ts';

const PERSONAL = { kind: 'personal', id: 'me' } as const;

function setup(backfill = true) {
  const databases = new DatabaseProviders({ dataDir: tempDir('manifest-backfill'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const audits: string[] = [];
  const manifests = new Manifests({ backfill, audit: (n) => audits.push(`${n.action}|${n.detail}`) });
  const workflows = new WorkflowStore({ databases, manifests, lang: celLanguage(2_000), nameChars: 120, published: () => {} });
  return { databases, workflows, audits };
}

async function twoVersions(workflows: WorkflowStore) {
  const { workflow } = await workflows.create('Legacy', PERSONAL, 'person:owner');
  await workflows.saveDraft(workflow.id, 1, httpDefinition('https://a.example.com/x'), { nodes: {} });
  const v1 = (await workflows.publish(workflow.id, 'person:owner')).version;
  await workflows.approveVersion(workflow.id, v1.id, (await workflows.manifestOfVersion(workflow.id, v1.id)).hash, 'person:owner');
  await workflows.saveDraft(workflow.id, 2, httpDefinition('https://a.example.com/y'), { nodes: {} });
  const v2 = (await workflows.publish(workflow.id, 'person:owner')).version;
  return { id: workflow.id, v1: v1.id, v2: v2.id };
}

const forget = async (databases: DatabaseProviders) => {
  const db = await databases.store('structured');
  await db.run('DELETE FROM workflow_manifest_approval');
  await db.run('DELETE FROM workflow_manifest');
};

describe('migration of versions published before manifests', () => {
  it('approves only the version that is live, by migration, and audits it; older versions need approval', async () => {
    const { databases, workflows, audits } = setup();
    try {
      const w = await twoVersions(workflows);
      await forget(databases);
      expect((await workflows.manifestOfVersion(w.id, w.v1)).approval).toBeNull();
      const live = await workflows.manifestOfVersion(w.id, w.v2);
      expect(live.approval?.approvedBy).toBe('migration');
      expect(live.manifest.hosts).toEqual(['a.example.com']);
      expect(audits.filter((a) => a.startsWith('manifest approved|') && a.includes('by migration'))).toHaveLength(1);
      await expect(workflows.rollback(w.id, w.v1)).rejects.toMatchObject({ code: 'manifest-approval-required' });
    } finally { await databases.close(); }
  });

  it('with the backfill off nothing is approved', async () => {
    const { databases, workflows } = setup(false);
    try {
      const w = await twoVersions(workflows);
      await forget(databases);
      expect((await workflows.manifestOfVersion(w.id, w.v2)).approval).toBeNull();
    } finally { await databases.close(); }
  });

  it("a workflow ERZA ships is approved by app:system, even when it reaches more than before", async () => {
    const { databases, workflows } = setup();
    try {
      const id = await workflows.ensurePublished('system-flow', 'Shipped', SYSTEM_SCOPE, 'owner', httpDefinition('https://a.example.com/x'));
      const first = (await workflows.get(id)).workflow.publishedVersionId!;
      expect((await workflows.manifestOfVersion(id, first)).approval?.approvedBy).toBe('app:system');
      await workflows.ensurePublished(id, 'Shipped', SYSTEM_SCOPE, 'owner', httpDefinition('https://b.example.com/x'));
      const second = (await workflows.get(id)).workflow.publishedVersionId!;
      expect(second).not.toBe(first);
      expect((await workflows.manifestOfVersion(id, second)).approval?.approvedBy).toBe('app:system');
    } finally { await databases.close(); }
  });
});
