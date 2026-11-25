import type { WorkStep } from './timeline.ts';

export type ToolStep = Extract<WorkStep, { type: 'tool' }>;
export type AllowedStep = Extract<WorkStep, { type: 'allowed' }>;
export const allowedBy = (e: AllowedStep['event']): string => (e.decidedBy === 'rule' ? 'allowed by your rule' : 'allowed by policy');

const takes = (t: WorkStep | undefined, e: AllowedStep['event'], strict: boolean): t is ToolStep =>
  t?.type === 'tool' && !t.allowedBy && t.name === e.tool && (!strict || t.summary === e.summary);

// An allowed request joins the tool call it belongs to, found by name and summary right before or after it; the rest fold into one line.
export function attachAllowed(steps: WorkStep[]): WorkStep[] {
  const out = steps.map((s) => (s.type === 'tool' ? { ...s } : s));
  const gone = new Set<number>();
  for (const strict of [true, false]) {
    out.forEach((s, i) => {
      if (s.type !== 'allowed' || gone.has(i)) return;
      const t = [out[i - 1], out[i + 1]].find((c) => takes(c, s.event, strict));
      if (t) { (t as ToolStep).allowedBy = allowedBy(s.event); gone.add(i); }
    });
  }
  return out.filter((_, i) => !gone.has(i));
}
