import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { celLibrary } from '../../server/src/features/workflows/expression/cel-functions.ts';

export const LIMITS = { valueChars: 1_000, listItems: 50, regexChars: 40, regexStates: 60, jsonDepth: 4 };
export const cel = celLanguage(2_000, celLibrary(LIMITS), () => Date.UTC(2026, 10, 19, 8, 30));
export const run = (src: string, scope: Record<string, unknown> = {}, steps = 10_000) => {
  const r = cel.compile(src);
  if (!r.ok) throw new Error(r.error);
  return r.compiled.evaluate(scope, steps);
};
