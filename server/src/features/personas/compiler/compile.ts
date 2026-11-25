import type { PersonaV2 } from '../../../../../contracts/api.ts';
import { FRAME, HEADINGS, NOTES_LINE, LANGUAGE, PUSHBACK, PUSHBACK_LINE, THINKING, TONE, TRAIT, TRAITS_LINE, VALUE, VALUES_LINE } from './phrases.ts';

export interface CompileContext {
  maxChars: number;
  fileText: string | null;
  // Approved notes, and how they are fenced as data; both come from the caller so this stays pure.
  notes?: string[];
  fence?: (text: string) => string;
}

export class PersonaCompileError extends Error {
  readonly code: 'too-long' | 'bad-input';
  constructor(code: 'too-long' | 'bad-input', message: string) { super(message); this.code = code; }
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('"', "'").trim();
const section = (heading: string, lines: (string | null)[]): string | null => {
  const body = lines.filter((l): l is string => Boolean(l && l.trim())).join('\n\n');
  return body ? `## ${heading}\n${body}` : null;
};
const listed = <T extends string>(p: { picks: T[]; other: string[] }, words: Record<T, string>): string[] => [...(Object.keys(words) as T[]).filter((k) => p.picks.includes(k)).map((k) => words[k]), ...p.other];

// Pure and deterministic: the same persona and context give the same bytes, for every agent and model.
export function compilePersona(persona: PersonaV2, { maxChars, fileText, notes = [], fence = (t) => t }: CompileContext): string {
  const { identity, personality: p } = persona;
  const name = oneLine(identity.name);
  if (!name) throw new PersonaCompileError('bad-input', 'The persona has no name.');
  const traits = listed(p.traits, TRAIT);
  const values = listed(p.values, VALUE);
  const pushes = listed(p.pushesBack, PUSHBACK);
  const parts = [
    FRAME(name),
    section(HEADINGS.purpose, [identity.purpose]),
    section(HEADINGS.language, [LANGUAGE[p.language]]),
    section(HEADINGS.tone, [p.tone && TONE[p.tone]]),
    section(HEADINGS.character, [traits.length ? TRAITS_LINE(traits) : null, p.thinking && THINKING[p.thinking]]),
    section(HEADINGS.priorities, [values.length ? VALUES_LINE(values) : null, pushes.length ? PUSHBACK_LINE(pushes) : null]),
    section(HEADINGS.instructions, [p.freeText.trim(), fileText?.trim() ?? null]),
    section(HEADINGS.notes, notes.length ? [NOTES_LINE, fence(notes.map((n) => `- ${oneLine(n)}`).join('\n'))] : []),
  ].filter((s): s is string => s !== null);
  const text = parts.join('\n\n');
  if (text.length > maxChars) throw new PersonaCompileError('too-long', `The compiled persona is ${text.length.toLocaleString()} characters, over the limit of ${maxChars.toLocaleString()} (ACC_PERSONA_COMPILED_CHARS). Shorten its instructions.`);
  return text;
}
