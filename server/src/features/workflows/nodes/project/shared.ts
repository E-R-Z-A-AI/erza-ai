import { z } from 'zod';
import type { WorkflowDefinition, WorkflowNode } from '../../../../../../contracts/workflows.ts';
import type { ProjectBindings } from '../../engine/project-port.ts';
import type { NodeContext } from '../../engine/steps.ts';
import { around, edge } from '../sample.ts';
import type { NodeTraits } from '../module.ts';

export const SAMPLE_PROJECT = 'sample-project';
export const PROJECT_TRAITS = { needs: ['erza-store'], project: true, exportable: false, reason: 'it reads or changes a project and its board in ERZA, which an exported runner does not have' } as const satisfies NodeTraits;

export const projectPath = z.string().min(1).max(500).refine((p) => !p.includes('\0') && !p.includes('\\') && !/^([a-zA-Z]:|\/)/.test(p) && !p.split('/').includes('..'), 'must be a folder inside the project');

export function projectOf(ctx: NodeContext): { project: ProjectBindings; projectId: string } {
  if (!ctx.bindings.project) throw new Error('Project, kit and board steps are switched off on this computer.');
  if (!ctx.run.projectId) throw new Error('This step runs in a project.');
  return { project: ctx.bindings.project, projectId: ctx.run.projectId };
}

const isExpression = (v: unknown): v is { lang: string; src: string } => !!v && typeof v === 'object' && 'src' in v;
export const valueOf = (ctx: NodeContext, v: unknown): unknown => (isExpression(v) ? ctx.evaluate(v) : v);

// A string a step needs from an expression; anything else fails the step.
export function textOf(ctx: NodeContext, v: unknown, what: string): string | undefined {
  if (v === undefined) return undefined;
  const value = valueOf(ctx, v);
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new Error(`${what} must be text.`);
  return value;
}

export const inProject = (node: WorkflowNode, state: WorkflowDefinition['state'] = {}): WorkflowDefinition =>
  ({ ...around([node], [edge('start', node.id), edge(node.id, 'end')], state), settings: { projectId: SAMPLE_PROJECT } });
