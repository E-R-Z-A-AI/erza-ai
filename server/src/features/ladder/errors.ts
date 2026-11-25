export type EngineErrorClass = 'overflow' | 'rate-limit' | 'auth' | 'unavailable' | 'other';
export type EngineAction = 'retry' | 'escalate' | 'stop';

const CLASSES: [EngineErrorClass, RegExp][] = [
  ['overflow', /context (length|window)|maximum context|too many tokens|prompt is too long|token limit|exceeds the (model|context)/i],
  ['rate-limit', /\b429\b|rate.?limit|too many requests|quota|overloaded/i],
  ['auth', /\b40[13]\b|unauthori[sz]ed|forbidden|invalid.{0,20}api key|authentication/i],
  ['unavailable', /could not be reached|did not answer|\b50[0234]\b|ECONNREFUSED|unavailable|not loaded/i],
];

// A credential problem needs a person, so it never walks up the ladder; a rate limit is worth one more try; the rest go up.
const ACTION: Record<EngineErrorClass, EngineAction> = { overflow: 'escalate', 'rate-limit': 'retry', auth: 'stop', unavailable: 'escalate', other: 'escalate' };

export function classifyEngineError(message: string): { kind: EngineErrorClass; action: EngineAction } {
  const kind = CLASSES.find(([, re]) => re.test(message))?.[0] ?? 'other';
  return { kind, action: ACTION[kind] };
}
