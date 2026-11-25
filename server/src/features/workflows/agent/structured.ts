import { Output } from 'ai';
import { parseAgainst } from './guard-schema.ts';

// Plain JSON mode: the schema travels in the prompt, so a provider without structured outputs still answers in JSON.
export const answerOutput = () => Output.json();

// JSON mode alone does not carry the schema to every provider, so the prompt states it too.
export const withSchema = (prompt: string, schema: object): string => `${prompt}\n\nAnswer with only a JSON object that matches this JSON Schema, no other text:\n${JSON.stringify(schema)}`;

// A model that wraps its JSON in a sentence still answered: the object between the first brace and the last is read.
const inner = (text: string): string => {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  return from >= 0 && to > from ? text.slice(from, to + 1) : text;
};

export const readAnswer = (schema: object, text: string) => {
  const plain = parseAgainst(schema, text);
  return plain.ok ? plain : parseAgainst(schema, inner(text));
};
