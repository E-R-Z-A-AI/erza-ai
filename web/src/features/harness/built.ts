import type { HarnessSpec } from '../../../../contracts/api.ts';
import { column } from './looks.ts';

const TASK_WORDS: Record<NonNullable<HarnessSpec['built']>, string> = { none: 'Not built', partial: 'Partly built', done: 'Built' };

// SPEC-INDEX writes Built by hand: a mark, words, or both.
export function indexWords(cell: string): string {
  const t = cell.trim();
  const mark = /^(✅|✔️?|☑️?)\s*/u.exec(t) ? 'Built' : /^(❌|✖️?|✗|⬜)\s*/u.exec(t) ? 'Not built' : null;
  if (!mark) return t;
  const rest = t.replace(/^(✅|✔️?|☑️?|❌|✖️?|✗|⬜)\s*/u, '');
  return rest ? `${mark}: ${rest}` : mark;
}

// The tasks speak when they cover criteria; otherwise the index row does.
export function builtWords(spec: Pick<HarnessSpec, 'built' | 'indexed'>): { text: string; from: 'tasks' | 'index' } | null {
  if (spec.built === 'done' || spec.built === 'partial') return { text: TASK_WORDS[spec.built], from: 'tasks' };
  const index = indexWords(column(spec.indexed, 'Built'));
  if (index) return { text: index, from: 'index' };
  return spec.built === 'none' ? { text: TASK_WORDS.none, from: 'tasks' } : null;
}
