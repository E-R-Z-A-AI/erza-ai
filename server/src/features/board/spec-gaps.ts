import type { KitSpecGap } from '../../../../contracts/board.ts';
import type { HarnessSpec } from '../../../../contracts/knowledge.ts';

const BUILT_MARK = /^(✅|✔️?|☑️?)/u;

const indexSaysBuilt = (row: Record<string, string> | null): boolean => {
  const key = row && Object.keys(row).find((k) => k.toLowerCase() === 'built');
  return !!key && BUILT_MARK.test(row[key].trim());
};

// A spec SPEC-INDEX marks built may have been finished before tasks were kept.
export const specGaps = (specs: Pick<HarnessSpec, 'path' | 'number' | 'title' | 'tasks' | 'indexed'>[]): KitSpecGap[] =>
  specs.filter((s) => !s.tasks.length && !indexSaysBuilt(s.indexed)).map((s) => ({ file: s.path, number: s.number, title: s.title }));
