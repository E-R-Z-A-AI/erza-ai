import type { ValidationIssue, WorkflowNeed, WorkflowResponse } from './workflows.ts';
import type { PermissionManifest } from './permissions.ts';

// converted: same meaning; changed: converted with a difference the notes name; placeholder: a marked step the person must replace.
export type NodeOutcome = 'converted' | 'changed' | 'placeholder';

export interface NodeReport {
  sourceName: string;
  sourceType: string;
  nodeId: string | null;
  erzaType: string | null;
  outcome: NodeOutcome;
  notes: string[];
}

export interface ExternalConversion {
  name: string;
  nodes: NodeReport[];
  // dropped: steps with no place in a workflow, such as a model wired to nothing.
  counts: { converted: number; changed: number; placeholder: number; dropped: number };
  // What the person must do before the draft can run, in order.
  checklist: string[];
  needs: WorkflowNeed[];
  issues: ValidationIssue[];
  // Null when what the draft reaches could not be listed; saving then refuses.
  manifest: PermissionManifest | null;
  manifestHash: string | null;
}

export interface ExternalPreviewRequest { workflow: unknown; name?: string }
export interface ExternalSaveRequest extends ExternalPreviewRequest { manifestHash: string }
export type ExternalPreviewResponse = ExternalConversion;
export interface ExternalSaveResponse extends WorkflowResponse { conversion: ExternalConversion; importId: string }
