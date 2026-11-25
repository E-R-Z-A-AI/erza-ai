import type { MemoryKind } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { plainText } from '../../shared/rejections.ts';

export interface Candidate { kind: MemoryKind; text: string; why?: string; alternative?: string; confidence: number; quote?: string }

// Explicit cues in the person's own words, first match wins. Arabic has no \b in JS regexes, so it matches as written.
const CUES: { kind: MemoryKind; pattern: RegExp }[] = [
  { kind: 'decision', pattern: /\bwe(?:'ve| have)? (?:decided|agreed|chose|settled on)\b|قررنا|اعتمدنا/i },
  { kind: 'preference', pattern: /\bi(?:'d| would)? prefer\b|\bfrom now on\b|\balways\b|\bnever\b|بفضّ?ل|من هلأ|من هلق|دائم[اًا]|دايم[اًا]|أبد[اًا]|ابداً/i },
  { kind: 'fact', pattern: /\bremember\b|تذكّ?ر/i },
];
const LEAD = /^(?:please\s+)?remember(?:\s+that)?[\s,:]+|^تذكّ?ر(?:\s+أن(?:ه|ي)?)?[\s،:]+/i;
const SENSITIVE = /\b(?:password|passcode|passwd|pin code|otp|api[ _-]?key|secret|token|private key|credit card|card number|iban|ssn|social security)\b|كلمة (?:السر|المرور)|رقم البطاقة|\b\d{12,19}\b/i;

// The same sentence however it is cased, spaced or punctuated, with or without a leading "remember that".
export const norm = (t: string): string => plainText(t.trim().replace(LEAD, ''));

export const saysDecided = (text: string): boolean => CUES.some((c) => c.kind === 'decision' && c.pattern.test(text));

// "Always", "never", "from now on": an instruction meant to outlast the task it was given in.
export const saysLasting = (text: string): boolean => CUES.some((c) => c.kind === 'preference' && c.pattern.test(text));

const IDIOM = /\bnever\s?mind\b|\bnot always\b|\balmost always\b|\bas always\b/i;
const TOOL_NOISE = /```|^\s*(?:\$|>|at\s+\S+\s*\(|Error:|Traceback|npm |npx |git |cd )|[{};]{2,}|=>|^\S+:\/\/\S+$/i;

// Words that only look like a cue: an idiom, a pasted command or stack line, a bare link.
export const looksLikeNoise = (text: string): boolean => IDIOM.test(text) || TOOL_NOISE.test(text);

export const looksSensitive = (text: string): boolean => redactSecrets(text).redacted > 0 || SENSITIVE.test(text);

// The fallback when no chat model is configured: sentences the person wrote that carry an explicit cue.
export function ruleCandidates(said: string[], maxChars: number, minWords = 1): Candidate[] {
  const out: Candidate[] = [];
  for (const sentence of said.flatMap((t) => t.split(/(?<=[.!؟?])\s+|\n+/))) {
    const s = sentence.replace(/^\s*[-*•]\s*/, '').trim();
    if (s.length < 8 || /[?؟]$/.test(s)) continue;
    const cue = CUES.find((c) => c.pattern.test(s));
    if (!cue) continue;
    const text = s.replace(LEAD, '').trim();
    if (text && text.length <= maxChars && text.split(/\s+/).length >= minWords && !looksLikeNoise(s)) out.push({ kind: cue.kind, text: text[0].toLocaleUpperCase() + text.slice(1), confidence: 1 });
  }
  return out;
}
