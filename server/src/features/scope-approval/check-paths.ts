import fs from 'node:fs';
import path from 'node:path';
import type { ScopePathCheck } from '../../../../contracts/scope-approval.ts';
import type { ScopeApprovalConfig } from '../../shared/config/scope-approval.ts';
import type { TasksConfig } from '../../shared/config/tasks.ts';
import { readText } from '../../shared/paths.ts';
import { norm, protectedWrites, tooBroad } from '../tasks/index.ts';

const CONTRACT_FILE = /^(contract\.json|contract\.md)$/i;
const MAX_RULE_CHARS = 200;

// The kit's own protectedPaths: regular expressions over repository-relative paths.
function kitRules(root: string, limitChars: number): { re: RegExp; reason: string }[] {
  const text = readText(root, path.join(root, '.agents', 'harness', 'scopes.json'), limitChars);
  if (text === null) return [];
  try {
    const rules = (JSON.parse(text) as { protectedPaths?: unknown }).protectedPaths;
    if (!Array.isArray(rules)) return [];
    return rules.flatMap((r: { pattern?: unknown; reason?: unknown }) => {
      if (typeof r?.pattern !== 'string' || r.pattern.length > MAX_RULE_CHARS) return [];
      try { return [{ re: new RegExp(r.pattern, 'i'), reason: typeof r.reason === 'string' ? r.reason : 'protected by the kit' }]; } catch { return []; }
    });
  } catch { return []; }
}

const outside = (p: string): boolean => p.startsWith('/') || p.startsWith('\\') || p.startsWith('~') || /^[a-zA-Z]:/.test(p) || p.split(/[\\/]/).includes('..');

export function checkScopePaths(root: string, candidates: string[], held: string[], c: ScopeApprovalConfig & TasksConfig, limitChars: number): ScopePathCheck[] {
  const rules = kitRules(root, limitChars);
  const denied = c.scopeDeniedPaths.map((d) => norm(d).toLowerCase());
  const have = new Set(held.map((h) => norm(h)));
  const verdict = (raw: string): string | null => {
    if ([...raw].some((ch) => ch.charCodeAt(0) < 32) || raw.length > c.taskItemChars) return 'not a usable path';
    if (outside(raw)) return 'outside the project';
    const p = norm(raw);
    if (tooBroad(p)) return 'would let the task write almost anywhere';
    const lower = p.toLowerCase();
    if (denied.some((d) => lower === d || lower.startsWith(`${d}/`))) return 'a folder agents may never be allowed to change';
    if (CONTRACT_FILE.test(path.posix.basename(lower))) return 'a task contract file';
    const rule = rules.find((r) => r.re.test(p));
    if (rule) return `protected by the kit: ${rule.reason}`;
    if (protectedWrites(root, [p], c, limitChars).length) return 'a protected path; add it by hand in the task editor, which asks you to confirm it';
    if (have.has(p)) return 'already allowed';
    return null;
  };
  return candidates.map((raw) => { const why = verdict(raw); return { path: norm(raw), ok: why === null, why }; });
}

export const isLinkOrShared = (file: string): boolean => {
  try { const st = fs.lstatSync(file); return st.isSymbolicLink() || st.nlink > 1 || !st.isFile(); } catch { return false; }
};
