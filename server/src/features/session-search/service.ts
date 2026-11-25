import type { SessionEvent, SessionIndexState, SessionSearchHit, SessionSearchResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { snippet } from '../knowledge/index.ts';
import { messagesOf } from './messages.ts';
import { order } from './order.ts';
import { candidates, type Found, parseQuery } from './query.ts';
import { type Conversation, type MessageRow, type Scope, SessionIndex } from './store.ts';

// What the index needs of the sessions feature, supplied by the composition root.
export interface ConversationHead { id: string; projectId: string; projectName: string; title: string; createdAt: string; updatedAt: string; eventCount: number }
export interface SessionSource { list: () => ConversationHead[]; get: (id: string) => { events: SessionEvent[] } | undefined }

export interface Matches { hits: (SessionSearchHit & { row: MessageRow })[]; total: number; indexing: SessionSearchResponse['indexing'] }

const signatureOf = (h: ConversationHead) => `${h.updatedAt}\0${h.eventCount}\0${h.title}\0${h.projectName}`;

// Freshness: every search first brings the index up to date with the stored sessions, reading again only the
// conversations whose events, title or project name changed. A first build of many runs in the background.
export class SessionSearch {
  private readonly config: Config;
  private readonly source: SessionSource;
  private running: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private progress: { done: number; total: number } | null = null;

  constructor(config: Config, source: SessionSource) {
    this.config = config;
    this.source = source;
  }

  // One pass at a time; a change during it is picked up by one more pass after it.
  sync(): Promise<void> {
    if (this.running) return (this.queued ??= this.running.catch(() => {}).then(() => { this.queued = null; return this.sync(); }));
    const pass = this.pass().finally(() => { this.running = null; this.progress = null; });
    this.running = pass;
    return pass;
  }

  async rebuild(): Promise<SessionIndexState> {
    await this.running;
    SessionIndex.remove(this.config.sessionSearchIndex);
    await this.sync();
    return this.state();
  }

  state(): SessionIndexState {
    return { ...this.withIndex((index) => index.counts()), indexing: this.building() };
  }

  async find(query: string, scope: Scope, limit: number): Promise<Matches> {
    const pass = this.sync();
    pass.catch(() => {});
    if (!this.building()) await pass;
    const parsed = parseQuery(query, this.config.sessionSearchQueryTerms);
    const found = this.withIndex((index) => candidates(index, parsed, scope, this.config.sessionSearchPool, this.config.sessionSearchRankMax));
    // A conversation deleted while a pass ran is gone from the records before it is gone from the index.
    const live = found.filter((f) => this.source.get(f.conversation));
    const perConversation = new Map<string, number>();
    const kept: Found[] = [];
    for (const f of order(live, Date.now(), this.config.sessionSearchHalfLifeDays)) {
      const n = perConversation.get(f.conversation) ?? 0;
      if (n >= this.config.sessionSearchPerConversation || kept.length >= limit) continue;
      perConversation.set(f.conversation, n + 1);
      kept.push(f);
    }
    const words = [...parsed.phrases, ...parsed.terms];
    const hits = kept.map((f) => {
      const { snippet: text, marks } = snippet(f.text, words, this.config.sessionSearchSnippetChars);
      return { sessionId: f.conversation, title: f.title, projectId: f.projectId, projectName: f.projectName, seq: f.seq, at: f.at, who: f.who, snippet: text, marks, complete: f.complete, row: f };
    });
    return { hits, total: live.length, indexing: this.building() };
  }

  messages(conversation: string): MessageRow[] { return this.withIndex((index) => index.messages(conversation)); }

  async thread(id: string): Promise<{ conversation: Conversation; messages: MessageRow[] } | null> {
    await this.sync();
    return this.withIndex((index) => {
      const conversation = index.conversation(id);
      return conversation && this.source.get(id) ? { conversation, messages: index.messages(id) } : null;
    });
  }

  // A pass larger than one batch is a build the person can be told about; a few changed conversations are not.
  private building(): { done: number; total: number } | null {
    return this.progress && this.progress.total > this.config.sessionSearchBatch ? { ...this.progress } : null;
  }

  private withIndex<T>(run: (index: SessionIndex) => T): T {
    const index = SessionIndex.open(this.config.sessionSearchIndex);
    try { return run(index); } finally { index.close(); }
  }

  // Conversations are read in short slices, at most a batch and at most a slice of time each, with a yield between
  // them, so a first build never stalls session streams.
  private async pass(): Promise<void> {
    const heads = this.source.list();
    const held = this.withIndex((index) => index.signatures());
    const changed = heads.filter((h) => held.get(h.id) !== signatureOf(h));
    const present = new Set(heads.map((h) => h.id));
    this.progress = { done: 0, total: changed.length };
    this.withIndex((index) => index.transaction(() => { for (const id of held.keys()) if (!present.has(id)) index.remove(id); }));
    const progress = this.progress;
    for (let i = 0; i < changed.length;) {
      const end = Math.min(changed.length, i + this.config.sessionSearchBatch);
      const started = performance.now();
      this.withIndex((index) => index.transaction(() => {
        do {
          const h = changed[i++];
          const record = this.source.get(h.id);
          if (!record) { index.remove(h.id); continue; }
          index.put({ id: h.id, projectId: h.projectId, projectName: h.projectName, title: h.title, createdAt: h.createdAt, signature: signatureOf(h) }, messagesOf(record.events, this.config.sessionSearchMessageChars));
        } while (i < end && performance.now() - started < this.config.sessionSearchSliceMs);
      }));
      progress.done = i;
      if (i < changed.length) await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}
