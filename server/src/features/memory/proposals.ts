import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MemoryProposal } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { Rejections, type Hold } from '../../shared/rejections.ts';
import { writeAtomic } from '../../shared/store.ts';
import { norm } from './cues.ts';

const FILE = 'proposed.json';
const REJECTED = 'rejected.json';
// Each imported conversation counts as its own session; its title is hashed, not kept.
const origin = (p: MemoryProposal) => (p.source === 'import' ? `import:${createHash('sha256').update(p.sessionTitle).digest('hex').slice(0, 16)}` : p.sessionId);

// Candidates waiting for the person, newest first; the oldest fall off past the queue limit.
export class ProposalQueue {
  private readonly config: Config;
  readonly rejected: Rejections;
  constructor(config: Config) {
    this.config = config;
    this.rejected = new Rejections(path.join(config.memoryDir, REJECTED), { max: config.memoryRejectedMax, days: config.memoryRejectedDays, againAfter: config.memoryRejectedAgainAfter });
  }

  list(): MemoryProposal[] {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.config.memoryDir, FILE), 'utf8')) as unknown;
      return Array.isArray(raw) ? raw.filter((p): p is MemoryProposal => !!p && typeof p.id === 'string' && typeof p.text === 'string' && typeof p.kind === 'string') : [];
    } catch { return []; }
  }

  add(items: MemoryProposal[]): void {
    if (items.length) this.save([...items, ...this.list()].slice(0, this.config.memoryProposalQueue));
  }

  require(id: string): MemoryProposal {
    const found = this.list().find((p) => p.id === id);
    if (!found) throw new HttpError('No such proposal; it was already accepted or rejected.', 404);
    return found;
  }

  // The same words proposed again for the same project: counted on the waiting one, not queued twice.
  sawAgain(text: string, projectId: string | null, sessionId: string): boolean {
    const all = this.list();
    const key = norm(text);
    const hit = all.find((p) => p.projectId === projectId && norm(p.text) === key);
    if (!hit) return false;
    if (hit.sessionId !== sessionId) this.save(all.map((p) => (p === hit ? { ...p, seen: (p.seen ?? 0) + 1 } : p)));
    return true;
  }

  remove(id: string): void { this.save(this.list().filter((p) => p.id !== id)); }

  // Taken out of the queue without counting as turned down, so the same thing may be proposed again on better grounds.
  withdraw(gone: (p: MemoryProposal) => boolean): number {
    const all = this.list();
    const kept = all.filter((p) => !gone(p));
    if (kept.length !== all.length) this.save(kept);
    return all.length - kept.length;
  }

  reject(p: MemoryProposal): void {
    this.remove(p.id);
    this.rejected.reject(p.kind, norm(p.text), origin(p));
  }

  held(p: MemoryProposal): Hold { return this.rejected.check(p.kind, norm(p.text), origin(p)); }

  private save(items: MemoryProposal[]): void {
    fs.mkdirSync(this.config.memoryDir, { recursive: true });
    writeAtomic(path.join(this.config.memoryDir, FILE), JSON.stringify(items, null, 2));
  }
}
