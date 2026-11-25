import { randomBytes } from 'node:crypto';
import path from 'node:path';

// Kinds the browser shows itself: images in an <img>, PDF and HTML in a sandboxed frame.
const MEDIA: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  svg: 'image/svg+xml', pdf: 'application/pdf', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
};
// Text kinds are served redacted, the way every other preview of file text is.
export const TEXT_MEDIA = new Set(['svg', 'html', 'htm']);

export const extOf = (relative: string): string => path.extname(relative).slice(1).toLowerCase();
export const previewType = (relative: string): string | null => MEDIA[extOf(relative)] ?? null;

// No script runs, nothing loads from the network, and the frame gets an origin of its own: it cannot read this app or call /api.
export const PREVIEW_POLICY = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

interface Ticket { projectId: string; path: string; until: number }

// A frame or an image cannot send the bridge token, so it gets an unguessable address that expires instead.
export class PreviewTickets {
  private readonly held = new Map<string, Ticket>();
  private readonly ttlMs: number;

  constructor(ttlMs: number) { this.ttlMs = ttlMs; }

  issue(projectId: string, relative: string, now = Date.now()): string {
    for (const [id, t] of this.held) if (t.until <= now) this.held.delete(id);
    const id = randomBytes(24).toString('base64url');
    this.held.set(id, { projectId, path: relative, until: now + this.ttlMs });
    return id;
  }

  take(id: string, now = Date.now()): Ticket | null {
    const t = this.held.get(id);
    return t && t.until > now ? t : null;
  }
}
