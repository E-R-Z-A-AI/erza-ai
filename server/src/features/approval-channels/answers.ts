import type { Audit } from '../../shared/audit.ts';
import type { GuardedKind } from '../../shared/config/approval-channels.ts';
import type { RateLimiter } from '../../shared/rate-limit.ts';
import type { AskKind, AskSource, ChannelCard, Offer } from './port.ts';
import { english, type Lines } from './texts.ts';
import type { ActionTokens } from './tokens.ts';

export interface Sender { user: string; chat: string }
export type Pressed =
  | { kind: 'refused'; say: string }
  | { kind: 'confirm'; card: ChannelCard; token: string; say: string }
  | { kind: 'done'; card: ChannelCard; decision: 'approve' | 'reject'; say: string; delivered: boolean };

export interface AnswerDeps {
  channel: string;
  tokens: ActionTokens;
  allowed: () => Sender | null;
  enabled: () => boolean;
  open: (runId: string, interruptId: string) => Promise<ChannelCard | null>;
  decide: (runId: string, interruptId: string, decision: 'approve' | 'reject', by: string) => Promise<void>;
  sources?: () => Partial<Record<Exclude<AskKind, 'workflow'>, AskSource>>;
  // The first kind of act this card would do that the chat may not approve; null when none.
  blockedBy?: (card: ChannelCard) => GuardedKind | null;
  needsConfirm?: (card: ChannelCard) => boolean;
  paused?: () => boolean;
  lines?: () => Lines;
  audit: Audit;
  limiter: RateLimiter;
  tokenMaxMs: number;
  confirmMs: number;
  now?: () => number;
}

// Every answer from outside ERZA passes here: the paired sender, a live single-use token, an open approval, the chat's own limits, then the same decide path as the app.
export class ApprovalAnswers {
  private readonly d: AnswerDeps;
  constructor(deps: AnswerDeps) { this.d = deps; }

  private now(): number { return this.d.now?.() ?? Date.now(); }
  private t(): Lines { return this.d.lines?.() ?? english; }
  private expiry(card: ChannelCard, cap: number): number { return Math.min(this.now() + cap, card.dueAt ?? Infinity); }
  private source(kind: AskKind): AskSource | null {
    return kind === 'workflow' ? { open: this.d.open, decide: this.d.decide } : this.d.sources?.()[kind] ?? null;
  }

  blockedBy(card: ChannelCard): GuardedKind | null { return this.d.blockedBy?.(card) ?? null; }
  blockedLine(kind: GuardedKind): string { const t = this.t(); return t('blocked', { what: t(`what.${kind}`), setting: t(`setting.${kind}`) }); }

  offer(card: ChannelCard): Offer {
    const expiresAt = this.expiry(card, this.d.tokenMaxMs);
    const kind = card.kind && card.kind !== 'workflow' ? { kind: card.kind } : {};
    const mint = (decision: 'approve' | 'reject') => this.d.tokens.issue({ ...kind, runId: card.runId, interruptId: card.interruptId, decision, step: 'answer', expiresAt });
    return { approve: this.blockedBy(card) ? null : mint('approve'), reject: mint('reject') };
  }

  // A request typed in the chat is the person's own words: Activity names it only by kind.
  private detailOf(card: ChannelCard): string { return card.kind === 'proposal' ? 'a request from the chat' : `${card.workflowName}: ${card.step}`; }

  private refuse(why: string, say: string, detail = ''): Pressed {
    this.d.audit({ actor: 'app', area: 'approvals', action: `${this.d.channel} answer refused`, detail: detail.slice(0, 200), outcome: why });
    return { kind: 'refused', say };
  }

  async press(from: Sender, data: string): Promise<Pressed> {
    const t = this.t();
    try {
      if (this.d.limiter.take(from.user) > 0) return { kind: 'refused', say: t('tooManyTaps') };
      const who = this.d.allowed();
      if (!this.d.enabled() || !who) return this.refuse('not connected', t('notConnected'));
      if (from.user !== who.user || from.chat !== who.chat) return this.refuse('wrong sender', t('wrongSender'), `user ${from.user} chat ${from.chat}`);
      if (this.d.paused?.()) return this.refuse('paused', t('pausedTap'));
      const taken = this.d.tokens.take(data);
      if (!taken.ok) return this.refuse(taken.why, t(taken.why));
      const { runId, interruptId, decision, step, kind = 'workflow' } = taken.record;
      const source = this.source(kind);
      const found = source ? await source.open(runId, interruptId) : null;
      if (!source || !found) { this.d.tokens.revoke(interruptId); return this.refuse('approval closed', t('closed'), interruptId); }
      const card: ChannelCard = { ...found, kind };
      // Read again at the tap: a switch turned off since the message was sent wins.
      const blocked = decision === 'approve' ? this.blockedBy(card) : null;
      if (blocked) { this.d.tokens.revoke(interruptId); return this.refuse(`blocked: ${blocked}`, this.blockedLine(blocked), `${kind} ${this.detailOf(card)}`); }
      if (decision === 'approve' && step === 'answer' && (this.d.needsConfirm?.(card) ?? !!card.risk)) {
        const token = this.d.tokens.issue({ ...(kind !== 'workflow' ? { kind } : {}), runId, interruptId, decision, step: 'confirm', expiresAt: this.expiry(card, this.d.confirmMs) });
        this.d.audit({ actor: 'person', area: 'approvals', action: `${this.d.channel} confirmation asked`, detail: this.detailOf(card), outcome: 'awaiting confirm' });
        return { kind: 'confirm', card, token, say: t('confirmAsk') };
      }
      return await this.decide(source, card, decision, from);
    } catch {
      return this.refuse('failed', t('failed'));
    }
  }

  private async decide(source: AskSource, card: ChannelCard, decision: 'approve' | 'reject', from: Sender): Promise<Pressed> {
    const t = this.t();
    const label = decision === 'approve' ? 'approved' : 'rejected';
    const detail = this.detailOf(card);
    // Revoked before the decision runs, so a second button of the same approval tapped meanwhile finds it used.
    this.d.tokens.revoke(card.interruptId);
    try {
      await source.decide(card.runId, card.interruptId, decision, `${this.d.channel}:${from.user}`);
    } catch (e) {
      if ((e as { code?: string }).code !== 'delivery-failed') return this.refuse('failed', t('failed'), `status ${(e as { status?: number }).status ?? 'unknown'}`);
      this.d.audit({ actor: 'person', area: 'approvals', action: `${this.d.channel} answer`, detail, outcome: `${label}, delivery failed` });
      return { kind: 'done', card, decision, delivered: false, say: t('deliveryFailed') };
    }
    this.d.audit({ actor: 'person', area: 'approvals', action: `${this.d.channel} answer`, detail, outcome: label });
    return { kind: 'done', card, decision, delivered: true, say: decision === 'approve' ? t('approved') : t('rejected') };
  }
}
