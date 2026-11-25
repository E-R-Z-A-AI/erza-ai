import type { ValidationIssue } from '../../../../../contracts/workflows.ts';
import type { AgentTab } from './agent/agentModel.ts';
import type { FormContext } from '../SchemaForm.tsx';
import type { PickValue, RunData } from './valuePicker.ts';

// What a step type's own form receives: its config, how to change it, and what it may read.
export interface FormProps {
  node: string;
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  picks: PickValue[];
  run: RunData | null;
  ctx: FormContext;
  issues: ValidationIssue[];
  workflowId: string;
  tab: AgentTab;
  onTab: (tab: AgentTab) => void;
}
