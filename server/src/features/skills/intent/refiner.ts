import { createHash } from 'node:crypto';
import type { SessionStage, SkillChoice, SkillIntentRefinement } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { ChatService } from '../../models/index.ts';
import { intentMessages, intentSchema } from './prompt.ts';

export interface RefineInput { task: string; stage: SessionStage | null; candidates: SkillChoice[]; deterministic: SkillChoice[]; describe: (id: string) => string; worksWith?: ReadonlyMap<string, string[]>; chat: ChatService | null }

interface Verdict { needed: boolean; skills: string[]; reason: string }

function parse(reply: string, names: Set<string>): Verdict | null {
  try {
    const v = JSON.parse(reply) as Partial<Verdict>;
    if (typeof v.needed !== 'boolean' || !Array.isArray(v.skills)) return null;
    const skills = [...new Set(v.skills.filter((s): s is string => typeof s === 'string' && names.has(s)))];
    if (v.needed && skills.length === 0) return null;
    return { needed: v.needed, skills: v.needed ? skills : [], reason: typeof v.reason === 'string' ? v.reason.trim() : '' };
  } catch { return null; }
}

// Once the model says a skill is needed, the words-only picks stay beside its own: on the tuning set dropping them cost recall.
export const keepWords = (picked: SkillChoice[], words: SkillChoice[]): SkillChoice[] => [...picked, ...words.filter((w) => !picked.some((p) => p.id === w.id))];

// One chat call judges a short candidate list; any failure keeps the words-only result and says why.
export class IntentRefiner {
  private readonly config: Config;
  private readonly cache = new Map<string, { at: number; value: SkillIntentRefinement }>();

  constructor(config: Config) { this.config = config; }

  async refine(input: RefineInput): Promise<SkillIntentRefinement> {
    const started = performance.now();
    const done = (r: Omit<SkillIntentRefinement, 'durationMs'>): SkillIntentRefinement => ({ ...r, durationMs: Math.round(performance.now() - started) });
    const words = (fallback: string, model: string | null) => done({ chosen: input.deterministic, noneNeeded: input.deterministic.length === 0, model, fallback, reason: null });
    if (input.candidates.length === 0) return done({ chosen: [], noneNeeded: true, model: null, fallback: null, reason: 'Nothing in the library matches this task.' });
    if (!input.chat) return words('no chat model is set up', null);
    const byName = new Map<string, SkillChoice>();
    for (const k of input.candidates) if (!byName.has(k.name)) byName.set(k.name, k);
    const key = createHash('sha256').update(JSON.stringify([input.task, input.stage, [...byName.values()].map((k) => k.id), input.chat.id])).digest('hex');
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.config.skillIntentCacheMs) return hit.value;
    const messages = intentMessages(this.config.skillIntentPrompt, input.task, input.stage, [...byName.values()].map((k) => ({ name: k.name, description: input.describe(k.id), worksWith: input.worksWith?.get(k.id) })), this.config.skillDescriptionChars);
    let reply: string;
    try {
      reply = await input.chat.complete(messages, { json: intentSchema([...byName.keys()], this.config.skillIntentMaxSkills), maxTokens: this.config.skillIntentMaxTokens, signal: AbortSignal.timeout(this.config.skillIntentTimeoutMs) });
    } catch (e) {
      return words((e as Error).name === 'TimeoutError' ? `the chat model took longer than ${this.config.skillIntentTimeoutMs / 1000}s` : `the chat model failed: ${(e as Error).message}`, input.chat.id);
    }
    const verdict = parse(reply, new Set(byName.keys()));
    if (!verdict) return words('the chat model reply did not name valid candidates', input.chat.id);
    const picked = verdict.skills.slice(0, this.config.skillIntentMaxSkills).map((n) => ({ ...byName.get(n)!, reason: verdict.reason || byName.get(n)!.reason }));
    const chosen = verdict.needed && this.config.skillIntentKeepWords ? keepWords(picked, input.deterministic) : picked;
    const value = done({ chosen, noneNeeded: chosen.length === 0, model: input.chat.id, fallback: null, reason: verdict.reason || null });
    for (const [k, v] of this.cache) if (Date.now() - v.at >= this.config.skillIntentCacheMs) this.cache.delete(k);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }
}
