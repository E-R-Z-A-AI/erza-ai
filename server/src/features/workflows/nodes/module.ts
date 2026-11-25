import type { NodeReach } from '../../../../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { StepExecutor } from '../engine/steps.ts';
import type { NodeSpec } from '../registry.ts';

export type Need = 'network' | 'secrets' | 'files' | 'model' | 'code' | 'person' | 'erza-store' | 'outbound';
export type Risk = 'send' | 'delete' | 'share' | 'pay' | 'publish';

export type NodeReachFacts = Partial<Omit<NodeReach, 'type' | 'needs' | 'outbound' | 'untrusted'>>;

export type NodeTraits = {
  needs: readonly Need[];
  // A config-dependent risk, such as the action a service.action names.
  riskFor?: (config: unknown) => Risk | null;
  // What the generic scan of the manifest cannot see: connections, scopes, paths, profiles, tools, child workflows, inbound mode.
  reach?: (config: unknown) => NodeReachFacts;
  // True when the node's output is text from outside the computer or the person.
  untrusted?: boolean;
  // Why this config cannot be exported, for a type that otherwise can.
  exportBlocker?: (config: unknown) => string | null;
  // Runs only with ERZA's file store, so it is hidden while ACC_WORKFLOW_FILES is off.
  fileStore?: true;
  // Runs only with the agent browser, so it is hidden while ACC_BROWSER_ENABLED is off.
  browser?: true;
  // Runs only with the project bindings, so it is hidden while ACC_WORKFLOW_PROJECT_NODES is off.
  project?: true;
} & ({ exportable: true } | { exportable: false; reason: string });

export interface ConformanceSample {
  // A complete definition around this node, valid by validateWorkflow; it runs published as workflow id "sample".
  definition: WorkflowDefinition;
  input: Record<string, unknown>;
  expect: { status: 'finished' | 'failed' | 'parked'; state?: Record<string, unknown> };
}

export interface NodeModule {
  spec: NodeSpec<unknown>;
  traits: NodeTraits;
  sample: ConformanceSample;
  step: StepExecutor;
}
