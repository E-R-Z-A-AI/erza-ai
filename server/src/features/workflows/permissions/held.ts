import type { HeldVersion } from '../../../../../contracts/permissions.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { Manifests } from './service.ts';
import * as rows from './store.ts';

interface HeldRow { workflow_id: string; name: string; id: string; number: number; published_at: string }

// The newest version per workflow that is newer than the live one and was never approved.
export async function heldVersions(db: Database, manifests: Manifests, workflowId?: string): Promise<HeldVersion[]> {
  const found = await db.query<HeldRow>(
    `SELECT v.workflow_id, w.name, v.id, v.number, v.published_at FROM workflow_version v JOIN workflow w ON w.id = v.workflow_id
     LEFT JOIN workflow_version p ON p.id = w.published_version_id
     WHERE NOT EXISTS (SELECT 1 FROM workflow_manifest_approval a WHERE a.version_id = v.id)
       AND EXISTS (SELECT 1 FROM workflow_manifest m WHERE m.version_id = v.id)
       AND v.number > COALESCE(p.number, 0) ${workflowId ? 'AND v.workflow_id = $1' : ''}
     ORDER BY v.number DESC`, workflowId ? [workflowId] : []);
  const newest = [...new Map(found.map((r) => [r.workflow_id, r])).values()];
  const out: HeldVersion[] = [];
  for (const r of newest) {
    const held = (await rows.stored(db, r.id))!;
    const diff = await manifests.diffAgainstBaseline(db, r.workflow_id, held.manifest);
    if (diff.widened.length) out.push({ workflowId: r.workflow_id, workflowName: r.name, versionId: r.id, number: Number(r.number), hash: held.hash, diff, since: r.published_at });
  }
  return out;
}
