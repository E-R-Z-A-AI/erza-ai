import type { ChatService, DecisionService } from '../models/index.ts';
import type { Catalog, Target } from './catalog.ts';
import { decide, type DecideOptions, type Decided } from './decide.ts';
import { decideTyped, type TypedOptions } from './typed.ts';

// The Decisions model first when one is ready; the Chat model otherwise, and whenever the typed answer is not usable. Never both for one request unless falling back.
export async function route(models: { chat: ChatService; decisions: DecisionService | null }, text: string, catalog: Catalog, current: Target | null, options: DecideOptions & { typed: TypedOptions }, home: () => Target | null = () => current): Promise<Decided> {
  const typed = models.decisions ? await decideTyped(models.decisions, text, catalog, current, options.typed, home) : null;
  if (typed && 'decided' in typed) return { ...typed.decided, decision: { ...typed.decided.decision, decidedBy: 'decisions' } };
  const decided = await decide(models.chat, text, catalog, current, options, home);
  return { ...decided, decision: { ...decided.decision, decidedBy: 'chat', ...(typed ? { typedSkipped: typed.skipped } : {}) } };
}
