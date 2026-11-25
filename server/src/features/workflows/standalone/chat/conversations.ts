import { randomUUID } from 'node:crypto';
import type { WorkflowDefinition } from '../../../../../../contracts/workflows.ts';
import type { ChatMessage, Citation } from '../../../../../../contracts/workflow-chat.ts';
import { redactSecrets } from '../../../../shared/redact.ts';
import { latestReplies, withMessage } from '../../engine/chat-turns.ts';
import type { EngineEventBody } from '../../engine/port.ts';
import { runRule } from '../../agent/guard-rules.ts';
import type { RunnerConfig } from '../config.ts';
import type { Host } from '../host.ts';
import { HttpError, RateWindow } from '../http/limits.ts';
import type { FileRunStore, RunRecord } from '../store.ts';
import type { BundleLimits } from './limits.ts';
import { keyedHash, logLine } from './log.ts';
import type { Usage } from './usage.ts';

// handoff: open while staff are asked or talking; unavailable when the step left at once because nobody could be asked.
export interface ChatReply { conversationId: string; status: string; reply: string | null; replies: string[]; citations: Citation[]; awaiting: boolean; failure: string | null; refused: boolean; handoff: 'open' | 'unavailable' | null }
export type Channel = 'http' | 'telegram';
export interface Caller { sid: string; address: string; internal?: boolean; channel?: Channel; name?: string }
// Asks staff to take a conversation; false when nobody can be asked.
export interface HandoffDesk { ask(conversationId: string, caller: Caller, turns: ChatMessage[], dueAt: number | null): Promise<boolean> }
export interface ConversationDeps { host: Host; store: FileRunStore; config: RunnerConfig; def: WorkflowDefinition; limits: BundleLimits; usage: Usage; workflowHash: string }
export interface ConversationSummary { id: string; status: string; startedAt: string | null; lastAt: string | null; endedAt: string | null; messages: number }

export const DAY_CAP_TEXT = 'The assistant has reached its limit for today. Please try again tomorrow.';
const TERMINAL = ['finished', 'failed'];
const BRACES = /\{\{/g;

// Template braces in a visitor's text must never reach the runner's environment lookup.
export const cleanMessage = (text: string): string => redactSecrets(text).text.replace(BRACES, '{ {');

export class Conversations {
  private readonly d: ConversationDeps;
  private readonly perConversation: RateWindow;
  private readonly newPerAddress: RateWindow;
  private readonly busy = new Set<string>();
  private readonly seen = new Map<string, { at: number; reply: ChatReply }>();
  private inflight = 0;
  private readonly historyKey: string | null;
  private readonly replyKey: string | null;
  private desk: HandoffDesk | null = null;

  constructor(deps: ConversationDeps) {
    this.d = deps;
    this.perConversation = new RateWindow(60_000, deps.config.ratePerConversation);
    this.newPerAddress = new RateWindow(3_600_000, deps.config.newConversationsPerHour);
    const chat = deps.def.nodes.find((n) => n.type === 'chat.reply_wait' || n.type === 'chat.reply');
    this.historyKey = (chat?.config as { history?: string } | undefined)?.history ?? null;
    const entry = deps.def.nodes.find((n) => n.id === deps.def.entry);
    this.replyKey = entry?.type === 'trigger.chat' ? (entry.config as { reply: string }).reply : null;
  }

  private sanitise(text: string): string {
    const masked = redactSecrets(text).text;
    const links = runRule({ kind: 'urls', value: { allow: this.d.limits.linkHosts } }, masked, { regexChars: 0, textChars: Number.MAX_SAFE_INTEGER });
    return !links.passed && links.mask ? links.mask(masked) : masked;
  }

  private replyOf(run: RunRecord, refused: boolean, handoff: ChatReply['handoff'] = null): ChatReply {
    const values = { ...((run.output ?? {}) as Record<string, unknown>), ...run.vars.values };
    const said = this.historyKey ? latestReplies(values[this.historyKey]) : [];
    const held = run.status === 'finished' && this.replyKey ? values[this.replyKey] : null;
    const fallback = held === null || held === undefined ? null : typeof held === 'string' ? held : JSON.stringify(held);
    const texts = said.map((m) => this.sanitise(m.text));
    return {
      conversationId: run.id, status: run.status, reply: texts.length ? texts.join('\n\n') : fallback === null ? null : this.sanitise(fallback), replies: texts,
      citations: said.flatMap((m) => m.citations ?? []), awaiting: run.status === 'waiting', failure: run.failure ? 'The assistant could not answer.' : null, refused,
      handoff: handoff ?? (this.handedOff(run) ? 'open' : null),
    };
  }

  private guardKinds(nodeId: string): string[] {
    const rules = (this.d.def.nodes.find((n) => n.id === nodeId)?.config as { rules?: { kind: string }[] } | undefined)?.rules;
    return rules?.length ? [...new Set(rules.map((r) => r.kind))] : ['model'];
  }

  private refuse(status: number, message: string, headers: Record<string, string> = {}): never { throw new HttpError(status, message, headers); }

  attach(desk: HandoffDesk): void { this.desk = desk; }

  handedOff(run: RunRecord): boolean { return this.d.host.waitingAt(run) === 'chat.handoff'; }

  async message(caller: Caller, raw: unknown, conversationId?: string, key?: string, opts: { human?: boolean } = {}): Promise<ChatReply> {
    const { config, usage } = this.d;
    if (typeof raw !== 'string' || !raw.trim()) this.refuse(400, 'message: the text the visitor typed.');
    if (raw.length > config.messageChars) this.refuse(413, `A message is at most ${config.messageChars} characters.`);
    const cached = key && conversationId ? this.seen.get(`${conversationId}:${key}`) : undefined;
    if (cached) return cached.reply;
    if (!caller.internal) {
      const tooMany = (retry: number): never => { usage.change((c) => { c.limited += 1; }); logLine('chat.limited', { address: keyedHash(caller.address) }); return this.refuse(429, 'Too many messages; try again shortly.', { 'retry-after': String(retry) }); };
      if (usage.current().messages >= config.dailyMaxMessages || usage.tokensToday() >= config.dailyMaxTokens) { usage.change((c) => { c.limited += 1; }); this.refuse(503, DAY_CAP_TEXT, { 'retry-after': '3600' }); }
      if (this.inflight >= config.maxConcurrentRuns) tooMany(1);
      if (conversationId) { const r = this.perConversation.hit(conversationId); if (r.limited) tooMany(r.retryAfterS); } else { const r = this.newPerAddress.hit(caller.address); if (r.limited) tooMany(r.retryAfterS); }
    }
    const text = cleanMessage(raw.trim());
    if (conversationId && this.busy.has(conversationId)) this.refuse(409, 'The assistant is still answering the last message.');
    let rec: RunRecord | null = null;
    if (conversationId) {
      rec = this.owned(caller, conversationId);
      if (TERMINAL.includes(rec.status) || rec.endedAt) this.refuse(409, 'This conversation has ended; start a new one.');
      if (rec.workflowHash && rec.workflowHash !== this.d.workflowHash) { this.end(rec, 'Replaced by a new release.'); this.refuse(409, 'This conversation ended with an update; start a new one.'); }
      if (rec.status !== 'waiting' || this.handedOff(rec)) this.refuse(409, 'The assistant is still answering the last message.');
    }
    this.inflight += 1;
    if (conversationId) this.busy.add(conversationId);
    const started = Date.now();
    const refusals: string[] = [];
    const emit = (e: EngineEventBody) => { if (e.kind === 'guard' && e.outcome === 'failed') refusals.push(e.nodeId); };
    let run: RunRecord;
    let unavailable = false;
    try {
      if (conversationId) {
        logLine('chat.message', { conversation: conversationId });
        run = await this.d.host.say(conversationId, text, emit, opts.human === true);
      } else {
        const now = new Date().toISOString();
        if (!caller.internal) usage.change((c) => { c.conversations += 1; });
        run = await this.d.host.start({ message: text }, emit, { ...(key ? { idempotencyKey: `chat:${key}` } : {}), meta: { sid: caller.sid, startedAt: now, lastAt: now, endedAt: null, workflowHash: this.d.workflowHash, stateVersion: 1 } });
        logLine('chat.started', { conversation: run.id });
      }
      while (this.handedOff(run) && !(await this.asked(run, caller))) {
        unavailable = true;
        if (!caller.internal) usage.change((c) => { c.handoffs.unavailable += 1; });
        logLine('handoff.unavailable', { conversation: run.id });
        run = await this.d.host.handoff(run.id, 'unavailable', emit);
      }
    } finally {
      this.inflight -= 1;
      if (conversationId) this.busy.delete(conversationId);
    }
    const reply = this.replyOf(run, refusals.length > 0, unavailable && !this.handedOff(run) ? 'unavailable' : null);
    const ended = TERMINAL.includes(run.status);
    run.lastAt = new Date().toISOString();
    if (ended) run.endedAt = run.lastAt;
    this.d.store.save(run);
    if (!caller.internal) this.count(run, reply, refusals, Date.now() - started, caller.channel ?? 'http');
    logLine(refusals.length ? 'chat.refused' : 'chat.replied', { conversation: run.id, status: run.status, ms: Date.now() - started, ...(config.logContent && run.failure ? { failure: run.failure.slice(0, 300) } : {}) });
    if (ended && config.retentionDays === 0 && !caller.internal) this.d.store.remove(run.id);
    if (key) this.seen.set(`${run.id}:${key}`, { at: Date.now(), reply });
    return reply;
  }

  private async asked(run: RunRecord, caller: Caller): Promise<boolean> {
    if (!this.desk || caller.internal) return false;
    const open = Object.values(run.interrupts).find((i) => i.state === 'open');
    try { return await this.desk.ask(run.id, caller, this.history(run), open?.dueAt ?? null); } catch { return false; }
  }

  private history(run: RunRecord): ChatMessage[] {
    const held = this.historyKey ? run.vars.values[this.historyKey] : [];
    return Array.isArray(held) ? (held as ChatMessage[]) : [];
  }

  // A handoff ends by its exit, and the workflow goes on as after any message.
  async leave(id: string, port: 'back' | 'timeout'): Promise<ChatReply | null> {
    const rec = this.peek(id);
    if (!rec || !this.handedOff(rec) || this.busy.has(id)) return null;
    this.busy.add(id);
    try {
      const run = await this.d.host.handoff(id, port, () => {});
      run.lastAt = new Date().toISOString();
      if (TERMINAL.includes(run.status)) run.endedAt = run.lastAt;
      this.d.store.save(run);
      return this.replyOf(run, false);
    } finally { this.busy.delete(id); }
  }

  // A turn said between the visitor and staff joins the history the model may read later, inside its untrusted envelope.
  addTurn(id: string, role: 'user' | 'staff', text: string): void {
    const rec = this.peek(id);
    if (!rec || !this.historyKey) return;
    rec.vars.values[this.historyKey] = withMessage(this.history(rec), { role, text, at: new Date().toISOString() }, this.d.limits.chatHistoryMax);
    rec.lastAt = new Date().toISOString();
    this.d.store.save(rec);
  }

  // The visitor ended it: the next message starts a fresh conversation.
  finish(caller: Caller, id: string): void {
    const rec = this.owned(caller, id);
    if (TERMINAL.includes(rec.status)) return;
    rec.status = 'finished'; rec.vars.parked = {}; rec.endedAt = new Date().toISOString();
    for (const i of Object.values(rec.interrupts)) i.state = 'answered';
    this.d.store.save(rec);
  }

  private count(run: RunRecord, reply: ChatReply, refusals: string[], ms: number, channel: Channel): void {
    this.d.usage.change((c) => {
      c.messages += 1;
      c.channels[channel] = (c.channels[channel] ?? 0) + 1;
      c.latencyMs.push(ms);
      if (run.status === 'failed') c.failed += 1;
      else if (refusals.length) { for (const node of refusals) for (const k of this.guardKinds(node)) c.guardRefused[k] = (c.guardRefused[k] ?? 0) + 1; }
      else if (reply.reply === this.d.limits.ragNotFound) c.notFound += 1;
      else c.answered += 1;
    });
  }

  private owned(caller: Caller, id: string): RunRecord {
    let rec: RunRecord | null = null;
    try { rec = this.d.store.get(id); } catch { /* an id that is not a file name */ }
    if (!rec || !rec.sid || rec.sid !== caller.sid) this.refuse(404, 'No such conversation.');
    return rec;
  }

  private end(rec: RunRecord, why: string): void {
    rec.status = 'failed'; rec.failure = why; rec.endedAt = new Date().toISOString();
    this.d.store.save(rec);
  }

  transcript(caller: Caller, id: string): { conversationId: string; status: string; awaiting: boolean; messages: ChatMessage[] } {
    const rec = this.owned(caller, id);
    const held = this.historyKey ? rec.vars.values[this.historyKey] : [];
    const messages = (Array.isArray(held) ? (held as ChatMessage[]) : []).map((m) => ({ ...m, text: this.sanitise(m.text) }));
    return { conversationId: id, status: rec.status, awaiting: rec.status === 'waiting', messages };
  }

  rate(caller: Caller, id: string, messageIndex: unknown, rating: unknown): void {
    if (typeof messageIndex !== 'number' || !Number.isInteger(messageIndex) || messageIndex < 0 || (rating !== 'up' && rating !== 'down')) this.refuse(400, 'messageIndex and a rating of up or down are required.');
    const rec = this.owned(caller, id);
    rec.ratings = [...(rec.ratings ?? []).filter((r) => r.messageIndex !== messageIndex), { messageIndex, rating }];
    this.d.store.save(rec);
    this.d.usage.change((c) => { c.thumbs[rating] += 1; });
  }

  list(): ConversationSummary[] {
    return this.d.store.ids().flatMap((id) => {
      const r = this.d.store.get(id);
      if (!r?.sid) return [];
      const held = this.historyKey ? r.vars.values[this.historyKey] : [];
      return [{ id, status: r.status, startedAt: r.startedAt ?? null, lastAt: r.lastAt ?? null, endedAt: r.endedAt ?? null, messages: Array.isArray(held) ? held.length : 0 }];
    });
  }

  private peek(id: string): RunRecord | null { try { return this.d.store.get(id); } catch { return null; } }

  read(id: string): { conversationId: string; status: string; messages: ChatMessage[]; ratings: RunRecord['ratings'] } | null {
    const r = this.peek(id);
    if (!r?.sid) return null;
    const held = this.historyKey ? r.vars.values[this.historyKey] : [];
    return { conversationId: id, status: r.status, messages: Array.isArray(held) ? (held as ChatMessage[]) : [], ratings: r.ratings ?? [] };
  }

  erase(id: string): boolean {
    const r = this.peek(id);
    return !!r?.sid && this.d.store.remove(id);
  }

  async sweep(now = Date.now()): Promise<void> {
    const keep = this.d.config.retentionDays * 86_400_000;
    for (const [k, v] of this.seen) if (now - v.at > this.d.config.chatWaitMs * 5) this.seen.delete(k);
    for (const id of this.d.store.ids()) {
      const rec = this.d.store.get(id);
      if (!rec?.sid || this.busy.has(id)) continue;
      if (rec.status === 'waiting' && this.desk && this.handedOff(rec)) continue;
      if (rec.status === 'waiting') {
        const out = await this.d.host.expire(id, () => {}).catch(() => null);
        if (out) { logLine('chat.expired', { conversation: id }); if (TERMINAL.includes(out.status)) { out.endedAt = new Date(now).toISOString(); this.d.store.save(out); } }
      } else if (TERMINAL.includes(rec.status) && now - Date.parse(rec.endedAt ?? rec.lastAt ?? new Date(now).toISOString()) >= keep) this.d.store.remove(id);
    }
  }

  static newSid = (): string => randomUUID().replaceAll('-', '');
}
