import path from 'node:path';
import type { PlanSpec } from '../../../../contracts/api.ts';

export type Parsed = { spec: PlanSpec } | { error: string };

const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);

// The last fenced json block of the planner's answer, since earlier ones may be quoted examples.
export function parsePlanSpec(answer: string | null | undefined): Parsed {
  const blocks = [...(answer ?? '').matchAll(/```json\s*\r?\n([\s\S]*?)```/gi)];
  if (blocks.length === 0) return { error: 'The planner gave no fenced json block with a plan.' };
  let raw: unknown;
  try { raw = JSON.parse(blocks[blocks.length - 1][1]); } catch (e) { return { error: `The plan is not valid JSON: ${(e as Error).message}` }; }
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { error: 'The plan must be a JSON object.' };
  if (!text(o.goal)) return { error: 'The plan needs a goal.' };
  if (!Array.isArray(o.steps) || o.steps.length === 0) return { error: 'The plan needs at least one step.' };
  if (!texts(o.checks)) return { error: 'checks must be a list of non-empty texts.' };
  const steps: PlanSpec['steps'] = [];
  for (const [i, s] of (o.steps as Record<string, unknown>[]).entries()) {
    if (!s || typeof s !== 'object' || !text(s.title)) return { error: `Step ${i + 1} needs a title.` };
    if (!texts(s.files)) return { error: `Step ${i + 1}: files must be a list of paths.` };
    if (!text(s.check)) return { error: `Step ${i + 1} needs a check.` };
    steps.push({ title: s.title.trim(), files: s.files.map((f) => f.trim()), check: s.check.trim() });
  }
  return { spec: { goal: o.goal.trim(), steps, checks: o.checks.map((c) => c.trim()) } };
}

export interface PlanLimits { root: string; maxSteps: number; protects: (file: string) => boolean }

// The reason the plan may not run, or null.
export function planProblem(spec: PlanSpec, { root, maxSteps, protects }: PlanLimits): string | null {
  if (spec.steps.length > maxSteps) return `The plan has ${spec.steps.length} steps and the limit is ${maxSteps}.`;
  for (const [i, step] of spec.steps.entries()) {
    for (const file of step.files) {
      const rel = path.relative(root, path.resolve(root, file));
      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return `Step ${i + 1} names ${file}, which is outside the project.`;
      if (protects(file)) return `Step ${i + 1} touches ${file}, a protected path.`;
    }
  }
  return null;
}
