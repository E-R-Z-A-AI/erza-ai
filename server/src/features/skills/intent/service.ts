import type { SessionStage, SkillIntentRefinement } from '../../../../../contracts/api.ts';
import type { ModelServices } from '../../models/index.ts';
import { companionCaps } from '../graph/expand.ts';
import { SkillGraphCache } from '../graph/links.ts';
import type { SkillLibrary } from '../library.ts';
import { routerTuning } from '../router.ts';
import { SkillVectors } from '../semantic.ts';
import { SkillStacks } from '../stack.ts';
import { intentPool, poolSizes } from './candidates.ts';
import { IntentRefiner } from './refiner.ts';
import { refineTyped } from './typed.ts';
import { TaskRewriter } from './rewrite.ts';

// The measured intent path in one place, shared by the picker's refine call and sessions started without a picker.
export class SkillIntent {
  readonly graphs: SkillGraphCache;
  readonly vectors: SkillVectors;
  readonly stacks: SkillStacks;
  private readonly library: SkillLibrary;
  private readonly models: ModelServices;
  private readonly refiner: IntentRefiner;
  private readonly rewriter: TaskRewriter;

  constructor(library: SkillLibrary, models: ModelServices, files: (root: string) => readonly { path: string; type: string }[] = () => []) {
    this.library = library;
    this.models = models;
    this.graphs = new SkillGraphCache((skill) => library.graphEntry(skill));
    this.vectors = new SkillVectors(library.config, () => models.embeddings());
    this.stacks = new SkillStacks(library.config, library, files);
    this.refiner = new IntentRefiner(library.config);
    this.rewriter = new TaskRewriter(library.config);
  }

  // narrow: the arm that passed the held-out gate ran here (chat answered, meaning candidates present) and ACC_SKILL_NARROW is auto.
  // The typed arm only marks Suggested: its narrowing has not been measured against the held-out set.
  // useChat false: words and meaning only, nothing sent to the chat model.
  async refine(root: string, enabledIds: string[], prompt: string, stage: SessionStage | null, useChat = true): Promise<SkillIntentRefinement> {
    const config = this.library.config;
    const corpus = this.library.all();
    const chat = useChat ? this.models.chat() : null;
    const [meaning, rewrite] = await Promise.all([this.vectors.scores(corpus, prompt), this.rewriter.rewrite(prompt, chat)]);
    const pool = intentPool(corpus, { prompt, stage, enabledIds, semantic: null, meaning, rewrite, tuning: routerTuning(config), sizes: poolSizes(config), graph: this.graphs.graph(corpus), caps: companionCaps(config), fit: this.stacks.fit(root, corpus, new Set(enabledIds)) });
    const decisions = useChat ? this.models.decisions() : null;
    const input = { task: prompt, stage, candidates: pool.candidates, deterministic: pool.deterministic, describe: (id: string) => this.library.find(id)?.description ?? '' };
    const typed = decisions ? await refineTyped(decisions, input, { threshold: config.decisionsThreshold, timeoutMs: config.decisionsTimeoutMs, maxCandidates: config.decisionsMaxCandidates, maxSkills: config.skillIntentMaxSkills, descriptionChars: config.skillDescriptionChars, keepWords: config.skillIntentKeepWords }) : null;
    const result = typed ?? await this.refiner.refine({ task: prompt, stage, candidates: pool.candidates, deterministic: pool.deterministic, worksWith: pool.worksWith, describe: (id) => this.library.find(id)?.description ?? '', chat });
    return { ...result, narrow: config.skillNarrow === 'auto' && !typed && result.fallback === null && result.model !== null && meaning !== null };
  }

  chatCloud(): string | null {
    const s = [this.models.status('chat'), ...(this.models.decisions() ? [this.models.status('decisions')] : [])].find((x) => x.cloud);
    return s ? s.host : null;
  }

  // Skill ids for a session started without a picker, or null to keep every enabled skill.
  async narrow(root: string, enabledIds: string[], prompt: string, stage: SessionStage | null): Promise<string[] | null> {
    if (this.library.config.skillNarrow !== 'auto' || this.library.config.skillRouterStrategy !== 'intent' || enabledIds.length === 0 || !prompt.trim()) return null;
    const r = await this.refine(root, enabledIds, prompt, stage);
    return r.narrow ? r.chosen.map((c) => c.id) : null;
  }
}
