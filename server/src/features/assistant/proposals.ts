import { randomUUID } from 'node:crypto';
import type { AssistantProposal } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { TargetKind } from './catalog.ts';

// prompt and hash stay on the server: a confirm acts on what was decided, never on anything the client sends.
export interface StoredProposal extends AssistantProposal { kind: TargetKind; prompt: string; hash: string; modelId: string }

// Held in memory: a proposal is minutes old at most, so a restart simply asks again.
export class Proposals {
  private readonly items = new Map<string, StoredProposal>();
  private readonly ttlMs: number;
  private readonly limit: number;

  constructor(ttlMs: number, limit: number) {
    this.ttlMs = ttlMs;
    this.limit = limit;
  }

  add(fields: Omit<StoredProposal, 'id' | 'expiresAt'>): StoredProposal {
    this.sweep();
    while (this.items.size >= this.limit) this.items.delete(this.items.keys().next().value!);
    const proposal = { ...fields, id: randomUUID(), expiresAt: new Date(Date.now() + this.ttlMs).toISOString() };
    this.items.set(proposal.id, proposal);
    return proposal;
  }

  // Taken once: confirming or rejecting removes it, so a second confirm cannot act twice.
  take(id: string): StoredProposal {
    this.sweep();
    const proposal = this.items.get(id);
    if (!proposal) throw new HttpError('This proposal has expired or was already answered. Ask again.', 410);
    this.items.delete(id);
    return proposal;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, p] of this.items) if (Date.parse(p.expiresAt) <= now) this.items.delete(id);
  }
}
