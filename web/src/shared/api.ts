import type { SessionEvent } from '../../../contracts/api.ts';
import { parseEventLine, takeLines } from './ndjson.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) { super(message); this.status = status; if (code) this.code = code; }
}

// status 0 means the bridge could not be reached at all.
export function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<T> {
  return send<T>(path, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...init.headers },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: init.signal,
    credentials: 'same-origin',
  });
}

// One id per start attempt, kept until it succeeds, so a repeated send of it is answered with the first result.
export const newRequestId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

// A raw body, such as recorded audio, posted with its own content type.
export function upload<T>(path: string, body: Blob, signal?: AbortSignal): Promise<T> {
  return send<T>(path, { method: 'POST', headers: { 'content-type': body.type || 'application/octet-stream' }, body, signal, credentials: 'same-origin' });
}

// A JSON request whose answer is a file, such as spoken audio.
export async function fetchBlob(path: string, body: unknown, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal, credentials: 'same-origin' });
  if (!response.ok) throw new ApiError(`Request failed with ${response.status}`, response.status);
  return response.blob();
}

// A request made while the page closes is dropped by the browser unless it is marked to outlive the page.
let closing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { closing = true; }, { capture: true });
  window.addEventListener('pageshow', () => { closing = false; });
}

export const UNREACHABLE = 'ERZA is not answering right now. If it is not running, start it with "npm run erza -- start".';

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, closing ? { ...init, keepalive: true } : init);
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError(UNREACHABLE, 0);
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError((data as { error?: string } | null)?.error ?? `Request failed with ${response.status}`, response.status, (data as { code?: string } | null)?.code);
  if (data === null || typeof data !== 'object') throw new ApiError('The bridge answered with something that is not JSON.', response.status);
  return data as T;
}

// One batch per network chunk, so a burst of output costs one render instead of one per line.
export async function streamSession(id: string, after: number, onEvents: (events: SessionEvent[]) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/stream?after=${after}`, { credentials: 'same-origin', signal });
  if (!response.ok || !response.body) throw new ApiError(`Stream failed with ${response.status}`, response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const { lines, rest } = takeLines(buffer + decoder.decode(value, { stream: true }));
    buffer = rest;
    const events = lines.map(parseEventLine).filter((e): e is SessionEvent => e !== null);
    if (events.length) onEvents(events);
  }
}
