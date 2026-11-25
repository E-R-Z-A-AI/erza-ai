import type { ImprovementTarget } from '../../../../../contracts/improvement.ts';
import type { WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Scope } from '../../access/index.ts';
import type { WorkflowStore } from '../../workflows/index.ts';
import { changeRefusal, type ChangeRules, type CheckDeps } from './checks.ts';

export interface DataTargetDeps {
  workflows: Pick<WorkflowStore, 'get' | 'saveDraft' | 'createFrom' | 'setActive'>;
  checks: CheckDeps;
  scope: Scope;
  nameChars: number;
  audit: (action: string, outcome: string, detail: string) => void;
}

// Shown to the person as text, so a data change reads as a diff of lines.
export const definitionText = (d: unknown): string => `${JSON.stringify(d, null, 2)}\n`;

export function placeholderKey(node: WorkflowNode | undefined): string | null {
  if (node?.type !== 'data.set') return null;
  const sets = (node.config as { sets?: { key?: unknown; value?: { src?: unknown } }[] }).sets;
  return sets?.length === 1 && typeof sets[0]!.key === 'string' && /^todo\.n\d{1,6}$/.test(String(sets[0]!.value?.src ?? '').trim()) ? sets[0]!.key : null;
}

export function rulesFor(target: ImprovementTarget, before: WorkflowDefinition | null): ChangeRules {
  if (target.kind === 'workflow-new') return { nodeId: null, typeMay: 'change', scopesOnKnownConnection: false, profile: (p) => p.startsWith('persona:') };
  const nodeId = target.kind === 'workflow-step' ? target.nodeId : null;
  const placeholder = placeholderKey(before?.nodes.find((n) => n.id === nodeId)) !== null;
  return { nodeId, typeMay: placeholder ? 'change' : 'stay', scopesOnKnownConnection: placeholder, profile: () => false };
}

const parse = (text: string): WorkflowDefinition | null => { try { return text.trim() ? JSON.parse(text) as WorkflowDefinition : null; } catch { return null; } };
export const nameOfNew = (sequence: string, chars: number) => `Repeated steps: ${sequence}`.slice(0, chars);

// Reads and writes workflow drafts for a data proposal; an approval saves a new draft revision and never publishes.
export class DataTargets {
  private readonly d: DataTargetDeps;
  constructor(deps: DataTargetDeps) { this.d = deps; }

  async read(t: ImprovementTarget): Promise<{ name: string; text: string } | null> {
    if (t.kind === 'workflow-new') return { name: nameOfNew(t.sequence, this.d.nameChars), text: '' };
    if (t.kind !== 'workflow-step') return null;
    try {
      const { workflow, draft } = await this.d.workflows.get(t.workflowId);
      return { name: `${workflow.name}, step ${t.nodeId}`, text: definitionText(draft.definition) };
    } catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e; }
  }

  async refusal(t: ImprovementTarget, before: string, after: string): Promise<string | null> {
    const next = parse(after);
    if (!next) return 'the proposed workflow is not a definition';
    const prev = parse(before);
    if (t.kind === 'workflow-step' && !prev) return 'there is no draft to change';
    return changeRefusal(this.d.checks, prev, next, rulesFor(t, prev));
  }

  async apply(t: ImprovementTarget, after: string, before: string): Promise<void> {
    const why = await this.refusal(t, before, after);
    if (why) {
      this.d.audit('workflow change refused', 'denied', `${t.kind}: ${why}`);
      throw new HttpError(`Nothing was applied: ${why}.`, 409);
    }
    const definition = parse(after)!;
    if (t.kind === 'workflow-new') {
      const made = await this.d.workflows.createFrom(nameOfNew(t.sequence, this.d.nameChars), this.d.scope, this.d.scope.id, definition);
      await this.d.workflows.setActive(made.workflow.id, false);
      this.d.audit('workflow drafted from a proposal', 'applied', `workflow ${made.workflow.id}`);
      return;
    }
    if (t.kind !== 'workflow-step') throw new HttpError('This is not a workflow change.');
    const { draft } = await this.d.workflows.get(t.workflowId);
    if (definitionText(draft.definition) !== before) throw new HttpError('The draft changed since this was proposed, so nothing was applied.', 409);
    const saved = await this.d.workflows.saveDraft(t.workflowId, draft.revision, definition, draft.layout);
    this.d.audit('workflow draft changed from a proposal', 'applied', `workflow ${t.workflowId}, step ${t.nodeId}, draft revision ${saved.draft.revision}`);
  }
}
