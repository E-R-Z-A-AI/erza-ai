import { createHash } from 'node:crypto';

// How much of a provider's raw output an event keeps: full output up to outputChars, one-line summaries up to summaryChars.
export interface EventLimits { outputChars: number; summaryChars: number }

export function clip(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}\n… ${value.length - limit} more characters` : value;
}

export const inputKey = (input: unknown): string | undefined => (input == null ? undefined : createHash('sha1').update(JSON.stringify(input) ?? '').digest('hex').slice(0, 12));

export function summarize(input: unknown, limit: number): string {
  if (input == null) return '';
  if (typeof input === 'string') return clip(input, limit);
  const record = input as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'description']) {
    if (typeof record[key] === 'string') return clip(String(record[key]), limit);
  }
  return clip(JSON.stringify(input), limit);
}
