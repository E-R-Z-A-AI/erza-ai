import type { Config } from '../../../shared/config.ts';
import type { ChatService } from '../../models/index.ts';
import { TaskRewriter } from '../../skills/index.ts';
import type { Ranked } from './rank.ts';

export interface RankResult { ranked: Ranked[]; total: number }

export class QuestionRestater {
  private readonly enabled: boolean;
  private readonly rewriter: TaskRewriter;

  constructor(config: Config) {
    this.enabled = config.knowledgeRestate;
    this.rewriter = new TaskRewriter(config, { prompt: config.knowledgeRestatePrompt, timeoutMs: config.knowledgeRestateTimeoutMs, maxTokens: config.knowledgeRestateMaxTokens, cacheMs: config.knowledgeRestateCacheMs, cacheMax: config.knowledgeRestateCache });
  }

  of(question: string, chat: ChatService | null): Promise<string | null> {
    return this.enabled ? this.rewriter.rewrite(question, chat) : Promise.resolve(null);
  }
}

// Files from both searches, strong before weak, then by their best score; on a tie the question as written comes first.
export function mergeRanked(asked: RankResult, restated: RankResult, perFile: number): RankResult {
  const files = new Map<string, { hits: Ranked[]; ids: Set<number> }>();
  for (const hit of [...asked.ranked, ...restated.ranked]) {
    const file = files.get(hit.row.path) ?? { hits: [], ids: new Set<number>() };
    if (!file.ids.has(hit.row.id)) { file.ids.add(hit.row.id); file.hits.push(hit); }
    files.set(hit.row.path, file);
  }
  const best = (hits: Ranked[]) => Math.max(...hits.map((h) => h.score));
  const strong = (hits: Ranked[]) => hits.some((h) => !h.partial);
  const ordered = [...files.values()].sort((a, b) => Number(!strong(a.hits)) - Number(!strong(b.hits)) || best(b.hits) - best(a.hits));
  return { ranked: ordered.flatMap((f) => f.hits.slice(0, perFile)), total: files.size };
}
