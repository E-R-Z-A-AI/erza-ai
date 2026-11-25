// JavaScript methods and functions with an ERZA function of the same meaning; args counts what JavaScript passes.
export interface Mapped { erza: string; min: number; max: number }

export const METHODS: Readonly<Record<string, Mapped>> = {
  toLowerCase: { erza: 'lower', min: 0, max: 0 },
  toUpperCase: { erza: 'upper', min: 0, max: 0 },
  trim: { erza: 'trim', min: 0, max: 0 },
  includes: { erza: 'contains', min: 1, max: 1 },
  startsWith: { erza: 'startsWith', min: 1, max: 1 },
  endsWith: { erza: 'endsWith', min: 1, max: 1 },
  split: { erza: 'split', min: 1, max: 1 },
  join: { erza: 'join', min: 0, max: 1 },
  toString: { erza: 'string', min: 0, max: 0 },
  slice: { erza: 'slice', min: 1, max: 2 },
  padStart: { erza: 'padStart', min: 1, max: 2 },
};

export const FUNCTIONS: Readonly<Record<string, Mapped>> = {
  parseInt: { erza: 'int', min: 1, max: 1 },
  String: { erza: 'string', min: 1, max: 1 },
  'JSON.stringify': { erza: 'json.stringify', min: 1, max: 1 },
  'JSON.parse': { erza: 'json.parse', min: 1, max: 1 },
  'Math.round': { erza: 'round', min: 1, max: 1 },
  'Math.min': { erza: 'min', min: 2, max: 2 },
  'Math.max': { erza: 'max', min: 2, max: 2 },
};

export const OPERATORS: Readonly<Record<string, string>> = { '===': '==', '!==': '!=', '==': '==', '!=': '!=', '&&': '&&', '||': '||', '<': '<', '<=': '<=', '>': '>', '>=': '>=', '+': '+', '-': '-', '*': '*', '/': '/', '%': '%' };

// Names that read the other tool's host or its runtime; an expression that uses one is never translated.
export const REFUSED_ROOTS: Readonly<Record<string, string>> = {
  $env: 'it reads the other tool\'s environment variables',
  $vars: 'it reads the other tool\'s variables',
  $secrets: 'it reads the other tool\'s secrets',
  $fromAI: 'it asks a model to fill a tool argument, which ERZA steps do not do yet',
  $execution: 'it reads the other tool\'s run details',
  $workflow: 'it reads the other tool\'s workflow details',
  $getWorkflowStaticData: 'it reads the other tool\'s saved state',
};
