import { describe, expect, it } from 'vitest';
import type { PermissionManifest } from '../../contracts/permissions.ts';
import type { WorkflowDraft, WorkflowSummary } from '../../contracts/workflows.ts';
import { ExternalImports, type ExternalImportDeps } from '../../server/src/features/external-import/service.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { manifestOf } from '../../server/src/features/workflows/index.ts';
import { validateWorkflow } from '../../server/src/features/workflows/index.ts';
import { deps as convertDeps, fixture, lang } from './import-support.ts';

const SECRET_NAME = 'Very private step name';

function service(over: Partial<ExternalImportDeps> = {}) {
  const audit: AuditNote[] = [];
  const created: string[] = [];
  const { late: _late, ...convert } = convertDeps();
  const s = new ExternalImports({
    convert, ms: 1_000, clock: () => 0,
    validate: (d) => validateWorkflow(d, lang).issues,
    manifest: (d) => manifestOf(d),
    create: async (name) => { created.push(name); return { workflow: { id: 'w1', name, publishedVersionId: null, active: false } as WorkflowSummary, draft: {} as WorkflowDraft }; },
    receipts: { receipt: async () => ({ importId: 'i1' }), receiptOf: async () => null, forget: async () => {} },
    drop: async () => {},
    audit: (n) => audit.push(n),
    ...over,
  });
  return { s, audit, created };
}

const file = () => {
  const raw = fixture('basic') as { nodes: { name: string }[]; connections: Record<string, unknown> };
  return raw;
};

describe('the import service', () => {
  it('previews with the manifest and its hash, and saves only against that hash', async () => {
    const { s, created } = service();
    const preview = await s.preview(file(), undefined, 10);
    expect(preview.manifest?.code).toBe(true);
    expect(preview.manifestHash).toMatch(/^[0-9a-f]{64}$/);
    expect(preview.needs.map((n) => n.kind)).toEqual(expect.arrayContaining(['connection', 'review']));
    await expect(s.save(file(), undefined, 'stale')).rejects.toMatchObject({ status: 409 });
    expect(created).toEqual([]);
    const saved = await s.save(file(), undefined, preview.manifestHash);
    expect(saved).toMatchObject({ importId: 'i1', workflow: { publishedVersionId: null, active: false }, conversion: { name: 'Lead routing' } });
    expect(created).toEqual(['Lead routing']);
  });

  it('refuses to save when what the draft reaches cannot be listed, or takes too long; preview then shows no manifest', async () => {
    for (const manifest of [async (): Promise<PermissionManifest> => { throw new Error('down'); }, () => new Promise<PermissionManifest>(() => {})]) {
      const { s, created } = service({ manifest, ms: 50 });
      expect((await s.preview(file(), undefined, 10)).manifest).toBeNull();
      await expect(s.save(file(), undefined, 'x')).rejects.toMatchObject({ status: 503 });
      expect(created).toEqual([]);
    }
  });

  it('writes audit rows with ids, counts and reason codes only', async () => {
    const { s, audit } = service();
    const raw = file();
    raw.nodes[1]!.name = SECRET_NAME;
    raw.connections[SECRET_NAME] = raw.connections.Prepare;
    delete raw.connections.Prepare;
    (raw.connections.Start as { main: { node: string }[][] }).main[0]![0]!.node = SECRET_NAME;
    const preview = await s.preview(raw, undefined, 10);
    await s.save(raw, undefined, preview.manifestHash);
    await expect(s.save(raw, undefined, 'stale')).rejects.toThrow();
    await expect(s.preview({ nodes: 'no' }, undefined, 10)).rejects.toMatchObject({ status: 422 });
    expect(audit.map((a) => a.action)).toEqual(['workflow import previewed', 'workflow imported', 'workflow import refused', 'workflow import refused']);
    const text = JSON.stringify(audit);
    for (const leak of [SECRET_NAME, 'toLowerCase', 'fetch(', 'Lead routing', 'Connect the chat']) expect(text).not.toContain(leak);
    expect(audit[2]!.detail).toBe('reason manifest-changed, findings 0');
  });

  it('removes exactly what an import made', async () => {
    const dropped: unknown[] = [];
    const { s, audit } = service({ receipts: { receipt: async () => ({ importId: 'i1' }), receiptOf: async () => ({ created: [{ kind: 'workflow', id: 'w1' }] }), forget: async () => {} }, drop: async (c) => { dropped.push(...c); } });
    await s.remove('i1');
    expect(dropped).toEqual([{ kind: 'workflow', id: 'w1' }]);
    expect(audit.at(-1)).toMatchObject({ action: 'workflow import removed', detail: 'import i1' });
  });
});
