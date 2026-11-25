import type { ExpressionFunction, ExpressionLimits } from '../functions.ts';
import { capped, text } from './args.ts';

// Counted outside string literals before JSON.parse, so a deep document is refused before it is built.
function depthOver(src: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inString) { if (c === '\\') i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '[' || c === '{') { if (++depth > max) return true; }
    else if (c === ']' || c === '}') depth--;
  }
  return false;
}

// A model's answer often comes wrapped in one markdown fence; text inside a fence is never JSON itself.
const FENCED = /^\s*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```\s*$/i;

export const jsonFunctions = (limits: ExpressionLimits): ExpressionFunction[] => [
  { name: 'json.parse', arity: { min: 1, max: 1 }, call: (a, b) => {
    const raw = text('json.parse', a, 0);
    const src = FENCED.exec(raw)?.[1] ?? raw;
    if (src.length > limits.valueChars) throw new Error(`json.parse() reads at most ${limits.valueChars} characters.`);
    b.take(src.length);
    if (depthOver(src, limits.jsonDepth)) throw new Error(`json.parse() reads at most ${limits.jsonDepth} levels of nesting.`);
    try { return JSON.parse(src) as unknown; } catch { throw new Error('json.parse() got text that is not JSON.'); }
  } },
  { name: 'json.stringify', arity: { min: 1, max: 1 }, call: ([v], b) => {
    const out = JSON.stringify(v) ?? 'null';
    b.take(out.length);
    return capped(out, limits);
  } },
];
