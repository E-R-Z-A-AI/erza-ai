import type { ReactNode } from 'react';
import type { ValidationIssue } from '../../../../../contracts/workflows.ts';
import { TONE_TEXT } from '../../../shared/status.ts';
import { cx } from '../../../shared/ui.tsx';

export const SELECT = 'h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink';

const configPath = (i: ValidationIssue): string | null => /\/config\/(.*)$/.exec(i.pointer)?.[1] ?? null;

// The problems of one step that sit at a place in its config ("guards/0/rules", or anything under "tools").
export const issuesAt = (issues: ValidationIssue[], nodeId: string, path: string): ValidationIssue[] =>
  issues.filter((i) => i.nodeId === nodeId && i.edgeIndex === undefined && configPath(i) !== null && (configPath(i) === path || configPath(i)!.startsWith(`${path}/`)));

export function Inline({ list, id }: { list: ValidationIssue[]; id?: string }) {
  if (!list.length) return null;
  return (
    <ul id={id} aria-label="Problems with this field" className="space-y-0.5">
      {list.map((i, n) => <li key={n} className={cx('text-note font-medium', TONE_TEXT[i.level === 'error' ? 'bad' : 'warn'])}>{i.message}</li>)}
    </ul>
  );
}

export function Row({ label, htmlFor, hint, issues, children }: { label: string; htmlFor?: string; hint?: ReactNode; issues?: ValidationIssue[]; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-label font-medium text-faint">{label}</label>
      {children}
      {hint && <p className="text-note text-muted">{hint}</p>}
      <Inline list={issues ?? []} />
    </div>
  );
}

// A step's problems split by the field they belong to (the first part of the config path) and those that belong to no field.
export function byField(issues: ValidationIssue[], nodeId: string): { fields: Record<string, string[]>; rest: ValidationIssue[] } {
  const fields: Record<string, string[]> = {};
  const rest: ValidationIssue[] = [];
  for (const i of issues) {
    if (i.nodeId !== nodeId || i.edgeIndex !== undefined) continue;
    const field = configPath(i)?.split('/')[0];
    if (field) (fields[field] ??= []).push(i.message); else rest.push(i);
  }
  return { fields, rest };
}
