import { describe, expect, it } from 'vitest';
import type { InboxResponse } from '../../contracts/inbox.ts';
import type { WorkflowResponse } from '../../contracts/workflows.ts';
import { makeApp } from '../support/app.ts';
import { draftOf, httpDefinition, publish, publishApproved, quietDefinition, saveDefinition } from '../support/workflow-manifest.ts';

describe('a published version that reaches more waits visibly', () => {
  it('shows an Inbox item with what widens, and its Approve call makes the version live', async () => {
    const app = makeApp();
    try {
      const id = await draftOf(app, quietDefinition());
      const first = await publishApproved(app, id);
      const items = async () => (await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.id.startsWith('workflow-version:'));
      expect(await items()).toEqual([]);

      await saveDefinition(app, id, httpDefinition('https://a.example.com/x'));
      const wider = await publish(app, id);
      expect(wider.body.approval).toBe('required');

      const [item] = await items();
      expect(item).toMatchObject({ kind: 'approval', title: expect.stringContaining('version 2 waits for your approval') });
      expect(item!.detail).toContain('hosts: a.example.com');
      expect(item!.action).toMatchObject({ method: 'POST', confirm: true, body: { manifestHash: wider.body.manifestHash } });
      const held = await app.json<{ held: { number: number } | null }>(`/api/workflows/${id}/held-version`);
      expect(held.body.held?.number).toBe(2);

      const done = await app.json(item!.action!.path, { method: 'POST', body: item!.action!.body });
      expect(done.status).toBe(200);
      const live = (await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body.workflow.publishedVersionId;
      expect(live).toBe(wider.body.version.id);
      expect(live).not.toBe(first.version.id);
      expect(await items()).toEqual([]);
      expect((await app.json<{ held: unknown }>(`/api/workflows/${id}/held-version`)).body.held).toBeNull();
    } finally { await app.services.databases.close(); }
  }, 60_000);
});
