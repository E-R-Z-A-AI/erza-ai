import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { RunnerConfig } from '../config.ts';

export class HttpError extends Error {
  status: number;
  headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) { super(message); this.status = status; this.headers = headers; }
}

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export const tokenMatches = (given: string | undefined, token: string): boolean => timingSafeEqual(digest(given ?? ''), digest(`Bearer ${token}`));

export class RateWindow {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private readonly windowMs: number;
  private readonly limit: number;
  constructor(windowMs: number, limit: number) { this.windowMs = windowMs; this.limit = limit; }

  hit(key: string, now = Date.now()): { limited: boolean; retryAfterS: number } {
    for (const [k, w] of this.windows) if (now - w.start >= this.windowMs) this.windows.delete(k);
    const w = this.windows.get(key) ?? { start: now, count: 0 };
    w.count += 1;
    this.windows.set(key, w);
    return { limited: w.count > this.limit, retryAfterS: Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000)) };
  }
}

export async function readRaw(req: http.IncomingMessage, config: RunnerConfig): Promise<string> {
  if (Number(req.headers['content-length']) > config.maxBodyBytes) throw new HttpError(413, 'The request is too large.');
  const read = async (): Promise<string> => {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) { size += (c as Buffer).length; if (size > config.maxBodyBytes) throw new HttpError(413, 'The request is too large.'); chunks.push(c as Buffer); }
    return Buffer.concat(chunks).toString('utf8');
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new HttpError(408, 'The request body arrived too slowly.')), config.bodyTimeoutMs); });
  return Promise.race([read(), late]).finally(() => clearTimeout(timer));
}

export async function readJson(req: http.IncomingMessage, config: RunnerConfig): Promise<Record<string, unknown>> {
  const raw = await readRaw(req, config);
  let body: unknown;
  try { body = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'The body is not valid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'The body must be a JSON object.');
  return body as Record<string, unknown>;
}

// The socket address, or the one trustedProxies hops back in X-Forwarded-For.
export function addressOf(req: http.IncomingMessage, trustedProxies: number): string {
  const socket = req.socket.remoteAddress ?? 'unknown';
  if (!trustedProxies) return socket;
  const hops = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - trustedProxies] ?? socket;
}

export const send = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
};
