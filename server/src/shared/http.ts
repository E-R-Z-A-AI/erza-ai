import type { Context } from 'hono';

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  // Extra fields of the error body, such as the id of the run that blocks a start.
  details?: Record<string, unknown>;
  constructor(message: string, status = 400, code?: string, details?: Record<string, unknown>) { super(message); this.status = status; if (code) this.code = code; if (details) this.details = details; }
}

export async function readBody(c: Context): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new HttpError('The request body is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError('The request body must be a JSON object.');
  return parsed as Record<string, unknown>;
}

// A body's projectId: the project it was sent from, null for Home (empty or null), undefined when the sender did not say.
export const sentFrom = (v: unknown): string | null | undefined => (v === undefined ? undefined : typeof v === 'string' && v ? v : null);
