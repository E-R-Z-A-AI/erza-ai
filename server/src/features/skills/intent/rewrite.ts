import { createHash } from 'node:crypto';
import type { Config } from '../../../shared/config.ts';
import type { ChatService } from '../../models/index.ts';

const NEEDS_REWRITE = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

const SCHEMA = {
  type: 'object',
  properties: { intent: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' }, maxItems: 12 } },
  required: ['intent', 'keywords'], additionalProperties: false,
};

export interface RewriteTuning { prompt: string; timeoutMs: number; maxTokens: number; cacheMs: number; cacheMax: number }

export const skillRewriteTuning = (c: Config): RewriteTuning => ({ prompt: c.skillRewritePrompt, timeoutMs: c.skillRewriteTimeoutMs, maxTokens: c.skillRewriteMaxTokens, cacheMs: c.skillIntentCacheMs, cacheMax: Infinity });

// One short call restates a non-English task as English search words, so word retrieval can find what it names. Any failure: no rewrite.
export class TaskRewriter {
  private readonly tuning: RewriteTuning;
  private readonly cache = new Map<string, { at: number; text: string }>();

  constructor(config: Config, tuning: RewriteTuning = skillRewriteTuning(config)) { this.tuning = tuning; }

  static needed(task: string): boolean { return NEEDS_REWRITE.test(task); }

  async rewrite(task: string, chat: ChatService | null): Promise<string | null> {
    if (!chat || !TaskRewriter.needed(task)) return null;
    const key = createHash('sha256').update(`${chat.id}\n${task}`).digest('hex');
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.tuning.cacheMs) return hit.text;
    try {
      const reply = await chat.complete(
        [{ role: 'system', content: this.tuning.prompt }, { role: 'user', content: `<task>\n${task}\n</task>` }],
        { json: SCHEMA, maxTokens: this.tuning.maxTokens, signal: AbortSignal.timeout(this.tuning.timeoutMs) },
      );
      const v = JSON.parse(reply) as { intent?: unknown; keywords?: unknown };
      const words = Array.isArray(v.keywords) ? v.keywords.filter((k): k is string => typeof k === 'string') : [];
      const text = [typeof v.intent === 'string' ? v.intent : '', ...words].join(' ').trim();
      if (!text) return null;
      for (const [k, e] of this.cache) if (Date.now() - e.at >= this.tuning.cacheMs) this.cache.delete(k);
      this.cache.set(key, { at: Date.now(), text });
      if (this.cache.size > this.tuning.cacheMax) this.cache.delete(this.cache.keys().next().value!);
      return text;
    } catch { return null; }
  }
}
