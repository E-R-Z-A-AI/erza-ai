import type { SessionRecord } from '../../../../contracts/api.ts';

export type Failure = { kind: 'transient'; reason: string } | { kind: 'limit'; until: string | null } | null;

// Read in order against what the runtime reported: a usage or plan limit is never retried, whatever else the message says.
// reason null marks that limit.
const TABLE: [RegExp, string | null][] = [
  [/usage limit|(?<!rate[ -]?)limit reached|(hit|reached) your (\w+ )?limit|\bquota\b|out of credits|credit balance/i, null],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo|\bdns\b/i, 'a name lookup (DNS) error'],
  [/ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|network (error|is unreachable)|fetch failed|stream disconnected|connection (error|reset|refused|closed)/i, 'a connection error'],
  [/\b(status|error|code|http)[^\d\n]{0,12}(500|502|503|504|529)\b|overloaded|service unavailable|bad gateway|gateway timeout|internal server error/i, 'the provider being unavailable'],
  [/\b(status|error|code|http)[^\d\n]{0,12}429\b|rate.?limit|too many requests/i, 'a rate limit'],
];

// Claude has reported its limit as "…|<unix seconds>"; others say "try again at 3:45 PM" or "resets 3pm".
function until(text: string): string | null {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return `try again after ${new Date(Number(epoch[1]) * 1000).toISOString()}`;
  return /(try again|resets?)\s+(at|in|after|on)?\s*[^.\n|·]{1,60}/i.exec(text)?.[0].trim() ?? null;
}

export function classifyFailure(text: string): Failure {
  const row = TABLE.find(([pattern]) => pattern.test(text));
  if (!row) return null;
  return row[1] === null ? { kind: 'limit', until: until(text) } : { kind: 'transient', reason: row[1] };
}

// A run that read, wrote, said or asked anything has done work, so running it again could repeat it.
export const didWork = (r: SessionRecord): boolean => r.events.some((e) => e.kind === 'tool' || e.kind === 'text' || e.kind === 'approval');

// When to try again after this many tries, or null once they are used up or the try would reach the next slot.
export function retryAt(tries: number, minutes: number[], now: Date, nextSlot: Date): Date | null {
  if (tries >= minutes.length) return null;
  const at = new Date(now.getTime() + minutes[tries] * 60_000);
  return at < nextSlot ? at : null;
}
