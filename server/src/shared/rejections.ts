import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './store.ts';
import { DAY_MS } from './time.ts';

// Case, spacing and punctuation at a word's edges never make a turned-down suggestion new again; symbols and
// # % @ & * - do, since "C#", "80%" and "-2" say something else than "C", "80" and "2".
const EDGE = /(?<=^|\s)[^\P{P}#%@&*-]+|[^\P{P}#%@&*-]+(?=\s|$)/gu;
export const plainText = (t: string): string => t.toLocaleLowerCase().replace(/\s+/g, ' ').replace(EDGE, '').replace(/\s+/g, ' ').trim();

// key is a hash, never the words: what was turned down may be something the person did not want kept at all.
// seen: other sessions it came up in since; offered: the session it was offered again to, with again sessions behind it.
interface Held { key: string; session: string; at: string; seen: string[]; offered?: string; again?: number }
export interface RejectionLimits { max: number; days: number; againAfter: number }
export type Hold = { offer: false } | { offer: true; again?: number };

const keyOf = (kind: string, text: string) => createHash('sha256').update(`${kind}\0${text}`).digest('hex');

// Suggestions the person turned down, newest first, held back until they come up again in enough other sessions.
export class Rejections {
  private readonly file: string;
  private readonly limits: RejectionLimits;
  constructor(file: string, limits: RejectionLimits) { this.file = file; this.limits = limits; }

  count(): number { return this.list().length; }

  reject(kind: string, text: string, session: string): void {
    const key = keyOf(kind, text);
    this.save([{ key, session, at: new Date().toISOString(), seen: [] }, ...this.list().filter((h) => h.key !== key)]);
  }

  check(kind: string, text: string, session: string): Hold {
    const all = this.list();
    const held = all.find((h) => h.key === keyOf(kind, text));
    if (!held) return { offer: true };
    if (held.offered === session) return { offer: true, again: held.again };
    if (held.session === session || held.seen.includes(session)) return { offer: false };
    held.seen.push(session);
    if (held.seen.length >= this.limits.againAfter) Object.assign(held, { offered: session, again: held.seen.length, seen: [] });
    this.save(all);
    return held.offered === session ? { offer: true, again: held.again } : { offer: false };
  }

  clear(): number {
    const n = this.count();
    this.save([]);
    return n;
  }

  private list(): Held[] {
    const since = Date.now() - this.limits.days * DAY_MS;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
      return Array.isArray(raw) ? raw.filter((h): h is Held => !!h && typeof h.key === 'string' && typeof h.session === 'string' && Array.isArray(h.seen) && Date.parse(h.at) >= since) : [];
    } catch { return []; }
  }

  private save(items: Held[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    writeAtomic(this.file, JSON.stringify(items.slice(0, this.limits.max), null, 2));
  }
}
