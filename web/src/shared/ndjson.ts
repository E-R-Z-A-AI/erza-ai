import type { SessionEvent } from '../../../contracts/api.ts';

// A bad line is skipped, not thrown, so one broken event cannot end a session's live view.
export function parseEventLine(line: string): SessionEvent | null {
  const text = line.trim();
  if (!text) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const e = value as Record<string, unknown>;
  if (typeof e.kind !== 'string' || e.kind === 'ping' || typeof e.seq !== 'number') return null;
  return value as SessionEvent;
}

// Splits a growing buffer into complete lines and the unfinished rest.
export function takeLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n');
  return { lines: parts.slice(0, -1), rest: parts.at(-1) ?? '' };
}
