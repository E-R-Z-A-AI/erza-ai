import { HttpError } from '../../shared/http.ts';
import { foldText } from '../../shared/text.ts';

// Trimmed, deduped by folded spelling, and within the configured count and length.
export function cleanAliases(input: unknown, limits: { count: number; chars: number }): string[] {
  if (!Array.isArray(input) || input.some((a) => typeof a !== 'string')) throw new HttpError('aliases must be a list of names.');
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of input as string[]) {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    if (name.length > limits.chars) throw new HttpError(`A name is longer than ${limits.chars} characters.`);
    const key = foldText(name);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
  }
  if (kept.length > limits.count) throw new HttpError(`A project can have at most ${limits.count} other names.`);
  return kept;
}
