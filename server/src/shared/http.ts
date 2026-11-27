import type { Context } from 'hono';
import { readCapped } from './read-capped.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  // Extra fields of the error body, such as the id of the run that blocks a start.
  details?: Record<string, unknown>;
  constructor(message: string, status = 400, code?: string, details?: Record<string, unknown>) { super(message); this.status = status; if (code) this.code = code; if (details) this.details = details; }
}

export const BODY_LIMIT_KEY = 'jsonBodyLimit';
export interface BodyLimit { bytes: number; timeoutMs: number }

export async function readBody(c: Context): Promise<Record<string, unknown>> {
  const limit = c.get(BODY_LIMIT_KEY) as BodyLimit | undefined;
  const declared = Number(c.req.header('content-length'));
  if (limit && declared > limit.bytes) throw new HttpError('The request body is too large.', 413);
  // A body with no declared length (chunked) is counted as it arrives; one with a length cannot exceed it.
  const text = limit && !Number.isFinite(declared) && !c.req.raw.bodyUsed ? await readCapped(c.req.raw.body, limit.bytes, limit.timeoutMs) : await c.req.text();
  if (!text) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new HttpError('The request body is not valid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError('The request body must be a JSON object.');
  return parsed as Record<string, unknown>;
}

// A body's projectId: the project it was sent from, null for Home (empty or null), undefined when the sender did not say.
export const sentFrom = (v: unknown): string | null | undefined => (v === undefined ? undefined : typeof v === 'string' && v ? v : null);
