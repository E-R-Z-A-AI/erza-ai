import type { ManifestDiff, PermissionManifest } from '../../../../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';

export interface ManifestPort {
  manifestOf(definition: WorkflowDefinition): Promise<PermissionManifest>;
  diff(before: PermissionManifest | null, after: PermissionManifest): ManifestDiff;
}
