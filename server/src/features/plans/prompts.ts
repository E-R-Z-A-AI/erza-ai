import type { PlanSpec } from '../../../../contracts/api.ts';

export const plannerPrompt = (task: string, maxSteps: number): string => [
  'You are the planner for a task in ERZA. Change nothing: read what you need, then plan.',
  `Task:\n${task}`,
  'End your answer with one fenced json block and nothing after it, shaped exactly as {"goal": string, "steps": [{"title": string, "files": [project-relative paths the step may change], "check": string}], "checks": [string]}.',
  `Use at most ${maxSteps} steps, small enough that one agent can do each alone. "check" says how to tell the step worked; "checks" are for the whole plan.`,
].join('\n\n');

export function executorPrompt(spec: PlanSpec, index: number): string {
  const step = spec.steps[index];
  return [
    `This is step ${index + 1} of ${spec.steps.length} of a plan the person approved in ERZA. Do only this step.`,
    `Goal: ${spec.goal}`,
    `The plan:\n${spec.steps.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}`,
    `Your step: ${step.title}`,
    step.files.length ? `Files it concerns:\n${step.files.map((f) => `- ${f}`).join('\n')}` : '',
    `Check when done: ${step.check}`,
    spec.checks.length ? `Checks for the whole plan, run by the last step:\n${spec.checks.map((c) => `- ${c}`).join('\n')}` : '',
    'End with a short report: what you changed and what the check showed. If the check fails, say so plainly.',
  ].filter(Boolean).join('\n\n');
}
