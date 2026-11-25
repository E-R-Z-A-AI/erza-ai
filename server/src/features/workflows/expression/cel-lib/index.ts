import type { ExpressionFunction, ExpressionLimits, FunctionLibrary } from '../functions.ts';
import { capped } from './args.ts';
import { CORE } from './core.ts';
import { dateFunctions } from './date.ts';
import { jsonFunctions } from './json.ts';
import { listFunctions } from './list.ts';
import { mathFunctions } from './math.ts';
import { textFunctions } from './text.ts';

export const MACROS: readonly string[] = ['map', 'filter', 'exists', 'all'];

const libraryOf = (all: readonly ExpressionFunction[], limits?: ExpressionLimits): FunctionLibrary => {
  const byName = new Map(all.map((f) => [f.name, f]));
  return { get: (name) => byName.get(name), names: () => all.map((f) => f.name), ...(limits ? { limits } : {}) };
};

// Without limits only the core functions exist; every caller that runs workflows passes its configured limits.
export const CEL_FUNCTIONS: FunctionLibrary = libraryOf(CORE);

export function celLibrary(limits: ExpressionLimits): FunctionLibrary {
  const all = [...CORE, ...dateFunctions(limits), ...textFunctions(limits), ...listFunctions(limits), ...mathFunctions(), ...jsonFunctions(limits)];
  // Every produced text or list is capped in one place.
  return libraryOf(all.map((f) => ({ ...f, call: (args, budget) => capped(f.call(args, budget), limits) })), limits);
}
