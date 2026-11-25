import { createHash } from 'node:crypto';
import type { ManifestApproval, ManifestDiff, PermissionManifest } from '../../../../../contracts/permissions.ts';
import { jsonText, type Database } from '../../../shared/infrastructure/database/index.ts';
import { canonical } from '../canonical.ts';

export const manifestHash = (m: PermissionManifest): string => createHash('sha256').update(canonical(m)).digest('hex');

const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
interface ApprovalRow { version_id: string; hash: string; approved_by: string; approved_at: string; widened: unknown; three_way_off: boolean }
const approvalOf = (r: ApprovalRow): ManifestApproval => ({ versionId: r.version_id, hash: r.hash, approvedBy: r.approved_by, approvedAt: r.approved_at, widened: json(r.widened), threeWayOff: r.three_way_off });

export async function record(db: Database, versionId: string, workflowId: string, manifest: PermissionManifest): Promise<string> {
  const hash = manifestHash(manifest);
  await db.run('INSERT INTO workflow_manifest (version_id, workflow_id, hash, manifest, created_at) SELECT $1, $2, $3, $4::jsonb, $5 WHERE NOT EXISTS (SELECT 1 FROM workflow_manifest WHERE version_id = $1)', [versionId, workflowId, hash, jsonText(manifest), new Date().toISOString()]);
  return hash;
}

export async function stored(db: Database, versionId: string): Promise<{ manifest: PermissionManifest; hash: string } | null> {
  const row = (await db.query<{ manifest: unknown; hash: string }>('SELECT manifest, hash FROM workflow_manifest WHERE version_id = $1', [versionId]))[0];
  return row ? { manifest: json(row.manifest), hash: row.hash } : null;
}

// The newest approved version's manifest, which a new version is compared with.
export async function baseline(db: Database, workflowId: string): Promise<PermissionManifest | null> {
  const row = (await db.query<{ manifest: unknown }>('SELECT m.manifest FROM workflow_manifest m JOIN workflow_manifest_approval a ON a.version_id = m.version_id JOIN workflow_version v ON v.id = m.version_id WHERE m.workflow_id = $1 ORDER BY v.number DESC LIMIT 1', [workflowId]))[0];
  return row ? json(row.manifest) : null;
}

export async function approvalOfVersion(db: Database, versionId: string): Promise<ManifestApproval | null> {
  const row = (await db.query<ApprovalRow>('SELECT * FROM workflow_manifest_approval WHERE version_id = $1', [versionId]))[0];
  return row ? approvalOf(row) : null;
}

export async function approve(db: Database, input: { versionId: string; workflowId: string; hash: string; by: string; widened: ManifestDiff['widened']; threeWayOff?: boolean }): Promise<ManifestApproval> {
  await db.run('INSERT INTO workflow_manifest_approval (version_id, workflow_id, hash, approved_by, approved_at, widened, three_way_off) SELECT $1, $2, $3, $4, $5, $6::jsonb, $7 WHERE NOT EXISTS (SELECT 1 FROM workflow_manifest_approval WHERE version_id = $1)', [input.versionId, input.workflowId, input.hash, input.by, new Date().toISOString(), jsonText(input.widened), input.threeWayOff === true]);
  return (await approvalOfVersion(db, input.versionId))!;
}
