import type { Audit } from '../../shared/audit.ts';
import { labelOf } from './channel-card.ts';
import type { ApprovalAnswers } from './answers.ts';
import type { AskKind, ApprovalChannel, ChannelCard } from './port.ts';
import type { SentLog } from './sent-log.ts';
import { english, type Lines } from './texts.ts';
import type { ActionTokens } from './tokens.ts';

export interface DispatchDeps {
  channel: ApprovalChannel;
  answers: ApprovalAnswers;
  tokens: ActionTokens;
  sent: SentLog;
  open: () => Promise<ChannelCard[]>;
  outcome: (runId: string, interruptId: string, kind: AskKind) => Promise<string>;
  allowed: (workflowId: string) => boolean;
  // A card of a muted project stays in ERZA; it is still open, so it is not settled either.
  muted?: (card: ChannelCard) => Promise<boolean>;
  lines?: () => Lines;
  maxPending: number;
  remindBeforeMs?: number;
  perWorkflowPerMin: number;
  audit: Audit;
  warn: (line: string) => void;
  now?: () => number;
}

const MINUTE = 60_000;

// Sends each open approval to the channel once, and updates the message of one that closed some other way. A channel failure never touches the app's own path.
export class ApprovalDispatcher {
  private readonly d: DispatchDeps;
  private running = false;
  private again = false;
  private capped = false;
  private backlog = false;
  private openCount = 0;
  private readonly recent = new Map<string, number[]>();

  constructor(deps: DispatchDeps) { this.d = deps; }

  hasBacklog(): boolean { return this.backlog; }
  hasOpen(): boolean { return this.openCount > 0; }
  private t(): Lines { return this.d.lines?.() ?? english; }

  async sync(): Promise<void> {
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      do { this.again = false; await this.once(); } while (this.again);
    } catch (e) { this.d.warn(`Approvals in chat: ${e instanceof Error ? e.message : String(e)}`); } finally { this.running = false; }
  }

  private spent(workflowId: string, t: number): boolean {
    const hits = (this.recent.get(workflowId) ?? []).filter((x) => t - x < MINUTE);
    this.recent.set(workflowId, hits);
    return hits.length >= this.d.perWorkflowPerMin;
  }

  private async once(): Promise<void> {
    const { channel, sent } = this.d;
    const t = this.d.now?.() ?? Date.now();
    this.backlog = false;
    this.openCount = 0;
    if (!(await channel.ready())) return;
    const open = await this.d.open();
    this.openCount = open.length;
    const live = new Set(open.map((c) => c.interruptId));
    for (const [id, was] of Object.entries(sent.all(channel.id))) {
      if (live.has(id)) continue;
      this.d.tokens.revoke(id);
      await channel.settle(was.ref, was.label, await this.d.outcome(was.runId, id, was.kind ?? 'workflow').catch(() => this.t()('closedPlain'))).catch((e: unknown) => this.d.warn(`Approvals in chat: ${e instanceof Error ? e.message : String(e)}`));
      sent.forget(channel.id, id);
    }
    await this.remind(open, t);
    let waiting = 0;
    for (const card of open) {
      if (sent.get(channel.id, card.interruptId) || !this.d.allowed(card.workflowId) || (await this.d.muted?.(card))) continue;
      if (Object.keys(sent.all(channel.id)).length >= this.d.maxPending) { waiting++; continue; }
      if (this.spent(card.workflowId, t)) { waiting++; this.backlog = true; continue; }
      await this.send(card, t);
    }
    await this.noteBacklog(waiting);
  }

  private async remind(open: ChannelCard[], t: number): Promise<void> {
    const { channel, sent } = this.d;
    const before = this.d.remindBeforeMs ?? 0;
    if (before <= 0) return;
    for (const card of open) {
      const was = sent.get(channel.id, card.interruptId);
      if (!was || was.reminded || !card.dueAt || card.dueAt <= t || card.dueAt - t > before) continue;
      sent.markReminded(channel.id, card.interruptId);
      const minutes = Math.max(1, Math.ceil((card.dueAt - t) / MINUTE));
      await channel.notice(this.t()('reminder', { label: labelOf(card), minutes })).catch((e: unknown) => this.d.warn(`Approvals in chat: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  private async send(card: ChannelCard, t: number): Promise<void> {
    const { channel, sent } = this.d;
    let ref: string;
    try {
      ref = await channel.send(card, this.d.answers.offer(card));
    } catch (e) {
      this.d.tokens.revoke(card.interruptId);
      this.d.warn(`Approvals in chat: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.recent.set(card.workflowId, [...(this.recent.get(card.workflowId) ?? []), t]);
    try {
      sent.add(channel.id, card.interruptId, { ref, runId: card.runId, label: labelOf(card), ...(card.kind && card.kind !== 'workflow' ? { kind: card.kind } : {}) });
    } catch (e) {
      this.d.tokens.revoke(card.interruptId);
      this.d.warn(`Approvals in chat: ${e instanceof Error ? e.message : String(e)}`);
      await channel.settle(ref, labelOf(card), this.t()('openToAnswer')).catch(() => {});
    }
  }

  private async noteBacklog(waiting: number): Promise<void> {
    if (!waiting) { this.capped = false; return; }
    if (this.capped) return;
    this.capped = true;
    this.d.warn(`Approvals in chat: ${waiting} approvals are waiting in ERZA only (chat limit reached).`);
    this.d.audit({ actor: 'app', area: 'approvals', action: `${this.d.channel.id} send limit`, detail: `${waiting} waiting`, outcome: 'held in ERZA' });
    await this.d.channel.notice(waiting === 1 ? this.t()('backlogOne') : this.t()('backlogMany', { n: waiting })).catch(() => {});
  }
}
