import { settings } from '../../shared/settings.ts';
import { attachAllowed, type AllowedStep, type ToolStep } from './allowedFold.ts';
export type { ToolStep };
import type { WorkStep } from './timeline.ts';

export type WorkItem = { type: 'step'; step: WorkStep } | { type: 'run'; key: string; tools: ToolStep[] } | { type: 'allowed'; key: string; steps: AllowedStep[] };

const isQuiet = (s: WorkStep): s is ToolStep =>
  s.type === 'tool' && s.done && !s.isError && (settings.readTools.includes(s.name) || settings.searchTools.includes(s.name));

export function foldRuns(steps: WorkStep[]): WorkItem[] {
  const out: WorkItem[] = [];
  for (const step of attachAllowed(steps)) {
    const last = out.at(-1);
    if (step.type === 'allowed') {
      if (last?.type === 'allowed') last.steps.push(step);
      else out.push({ type: 'allowed', key: `a${step.key}`, steps: [step] });
    } else if (isQuiet(step) && last?.type === 'run') last.tools.push(step);
    else if (isQuiet(step)) out.push({ type: 'run', key: `r${step.key}`, tools: [step] });
    else out.push({ type: 'step', step });
  }
  return out;
}

export function runSummary(tools: ToolStep[]): string {
  const searches = tools.filter((t) => settings.searchTools.includes(t.name)).length;
  const reads = tools.length - searches;
  const parts = [reads > 0 && `Read ${reads} ${reads === 1 ? 'file' : 'files'}`, searches > 0 && `searched ${searches} ${searches === 1 ? 'time' : 'times'}`].filter(Boolean) as string[];
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
