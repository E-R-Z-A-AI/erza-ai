import type { ManifestApproval, ManifestDiff, ManifestView, PermissionManifest } from '../../../../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import { MANIFEST_LIMIT_DEFAULTS } from '../../../shared/config/workflow-permissions.ts';
import type { Policy, Scope } from '../../access/index.ts';
import { diffManifests } from './diff.ts';
import { policyRefusal } from './policy-check.ts';
import { ManifestError, manifestOf, type ManifestLimits, type ManifestResolvers } from './manifest.ts';
import * as rows from './store.ts';

export type PublishCheck = (definition: WorkflowDefinition, manifest: PermissionManifest) => Promise<string | null>;
export interface ManifestsDeps {
  resolvers?: ManifestResolvers; limits?: ManifestLimits; audit?: Audit; backfill?: boolean;
  policy?: (scope: Scope, projectId: string | null) => Promise<Policy>;
  modelOf?: (profileId: string) => string | null;
  publishChecks?: readonly PublishCheck[];
}
export interface Settled { manifest: PermissionManifest; hash: string; diff: ManifestDiff; granted: boolean; announce: () => void }

async function firstRefusal(checks: readonly PublishCheck[], definition: WorkflowDefinition, manifest: PermissionManifest): Promise<string | null> {
  for (const check of checks) { const why = await check(definition, manifest); if (why) return why; }
  return null;
}

const names = (d: ManifestDiff) => d.widened.join(', ') || 'nothing';

export class Manifests {
  private readonly d: ManifestsDeps;
  constructor(deps: ManifestsDeps = {}) { this.d = deps; }

  private note(action: string, detail: string, outcome: string): void { this.d.audit?.({ actor: 'app', area: 'workflows', action, detail, outcome }); }

  async compute(definition: WorkflowDefinition): Promise<PermissionManifest> {
    try { return await manifestOf(definition, this.d.resolvers, this.d.limits ?? MANIFEST_LIMIT_DEFAULTS); } catch (e) {
      if (e instanceof ManifestError) throw new HttpError(`What this workflow can reach could not be listed, so it was not published: ${e.message}`, 409, 'manifest-unavailable');
      throw e;
    }
  }

  // Publishing refuses a manifest that exceeds the policy of its scope or the floor, or that another check refuses, before anything is stored.
  async refuse(definition: WorkflowDefinition, manifest: PermissionManifest, scope: Scope): Promise<void> {
    const policy = await this.d.policy?.(scope, definition.settings?.projectId ?? null);
    const why = (policy ? policyRefusal(manifest, policy, this.d.modelOf ?? (() => null)) : null) ?? (await firstRefusal(this.d.publishChecks ?? [], definition, manifest));
    if (why) {
      this.note('publish refused by manifest', why, 'refused');
      throw new HttpError(`This workflow was not published: ${why}`, 409, 'manifest-refused');
    }
  }

  async diffAgainstBaseline(db: Database, workflowId: string, manifest: PermissionManifest): Promise<ManifestDiff> {
    return diffManifests(await rows.baseline(db, workflowId), manifest);
  }

  // Records the manifest of a version and approves it when it widens nothing, or when ERZA itself ships it.
  async settle(db: Database, a: { workflowId: string; versionId: string; manifest: PermissionManifest; by: string; system: boolean }): Promise<Settled> {
    const held = await rows.stored(db, a.versionId);
    const manifest = held?.manifest ?? a.manifest;
    const hash = held?.hash ?? (await rows.record(db, a.versionId, a.workflowId, manifest));
    const diff = await this.diffAgainstBaseline(db, a.workflowId, manifest);
    if (await rows.approvalOfVersion(db, a.versionId)) return { manifest, hash, diff, granted: true, announce: () => {} };
    if (diff.widened.length && !a.system) {
      return { manifest, hash, diff, granted: false, announce: () => this.note('manifest approval required', `${a.versionId}: asks to widen ${names(diff)}`, 'refused') };
    }
    const by = a.system ? 'app:system' : 'auto:no-widening';
    await rows.approve(db, { versionId: a.versionId, workflowId: a.workflowId, hash, by, widened: diff.widened });
    return { manifest, hash, diff, granted: true, announce: () => this.note('manifest approved', `${a.versionId}: by ${by}; widened ${names(diff)}`, 'ran') };
  }

  // A version published before manifests existed gets its manifest on first read; the version live now is approved as it already runs.
  async view(db: Database, a: { workflowId: string; version: { id: string; definition: WorkflowDefinition }; live: boolean }): Promise<ManifestView> {
    let held = await rows.stored(db, a.version.id);
    if (!held) {
      const manifest = await this.compute(a.version.definition);
      held = { manifest, hash: await rows.record(db, a.version.id, a.workflowId, manifest) };
    }
    let approval = await rows.approvalOfVersion(db, a.version.id);
    if (!approval && a.live && (this.d.backfill ?? true)) {
      approval = await rows.approve(db, { versionId: a.version.id, workflowId: a.workflowId, hash: held.hash, by: 'migration', widened: [] });
      this.note('manifest approved', `${a.version.id}: by migration`, 'ran');
    }
    return { ...held, approval };
  }

  async approve(db: Database, a: { workflowId: string; version: { id: string; definition: WorkflowDefinition }; hash: string; by: string; threeWayOff?: boolean }): Promise<ManifestApproval> {
    const { manifest, hash, approval } = await this.view(db, { workflowId: a.workflowId, version: a.version, live: false });
    if (hash !== a.hash) throw new HttpError('This version changed since you looked at it. Open it again to see what it reaches, then approve.', 409, 'manifest-changed');
    if (approval) return approval;
    const diff = await this.diffAgainstBaseline(db, a.workflowId, manifest);
    const off = a.threeWayOff === true && manifest.threeWayOff;
    const made = await rows.approve(db, { versionId: a.version.id, workflowId: a.workflowId, hash, by: a.by, widened: diff.widened, threeWayOff: off });
    this.note('manifest approved', `${a.version.id}: by ${a.by}; widened ${names(diff)}`, 'ran');
    if (off) this.note('three-way opt-out set', a.version.id, 'ran');
    return made;
  }

  async requireApproved(db: Database, a: { workflowId: string; version: { id: string; definition: WorkflowDefinition } }): Promise<void> {
    const v = await this.view(db, { ...a, live: false });
    if (v.approval) return;
    const diff = await this.diffAgainstBaseline(db, a.workflowId, v.manifest);
    throw Object.assign(new HttpError(`This version reaches more than the one running now (${names(diff)}), so it needs your approval before it can be made current.`, 409, 'manifest-approval-required'), { manifest: v.manifest, manifestHash: v.hash, diff });
  }
}
