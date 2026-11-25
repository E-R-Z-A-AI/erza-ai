import { int, fraction } from './parse.ts';

export interface KnowledgeIndexConfig {
  knowledgeMaxFileBytes: number;
  knowledgePassageChars: number;
  knowledgeSkipPaths: string[];
  knowledgeSearchLimit: number;
  knowledgeSnippetChars: number;
  skillRecommendLimit: number;
  skillDescriptionChars: number;
  knowledgeMaxInflatedBytes: number;
  knowledgeIndexBatch: number;
  knowledgeBackgroundYieldMs: number;
  knowledgeQueryTerms: number;
  knowledgeCandidatePool: number;
  knowledgeHitsPerFile: number;
  knowledgeNameWeight: number;
  knowledgeStrongCoverage: number;
  knowledgeSizeExponent: number;
  skillRecommendMinScore: number;
  skillRecommendRelative: number;
  skillStageBoost: number;
  skillSimilarity: number;
  skillGlossaryWeight: number;
}

export function knowledgeIndexConfig(env: NodeJS.ProcessEnv): KnowledgeIndexConfig {
  return {
    knowledgeMaxFileBytes: int(env, 'ACC_KNOWLEDGE_MAX_FILE_BYTES', 20_000_000),
    knowledgePassageChars: int(env, 'ACC_KNOWLEDGE_PASSAGE_CHARS', 1_200),
    // Agent machinery, blank templates and lock files: they match many questions and answer none about the project.
    knowledgeSkipPaths: (env.ACC_KNOWLEDGE_SKIP_PATHS ?? '.claude/,.codex/,.harness-archive/,.agents/index.generated.json,.agents/HARNESS.md,.agents/WRITING.md,_TEMPLATE,pnpm-lock.yaml,package-lock.json,yarn.lock').split(',').map((d) => d.trim()).filter(Boolean),
    knowledgeSearchLimit: int(env, 'ACC_KNOWLEDGE_SEARCH_LIMIT', 20),
    knowledgeSnippetChars: int(env, 'ACC_KNOWLEDGE_SNIPPET_CHARS', 280),
    skillRecommendLimit: int(env, 'ACC_SKILL_RECOMMEND_LIMIT', 5),
    skillDescriptionChars: int(env, 'ACC_SKILL_DESCRIPTION_CHARS', 300),
    knowledgeMaxInflatedBytes: int(env, 'ACC_KNOWLEDGE_MAX_INFLATED_BYTES', 64_000_000),
    knowledgeIndexBatch: int(env, 'ACC_KNOWLEDGE_INDEX_BATCH', 25),
    knowledgeBackgroundYieldMs: int(env, 'ACC_KNOWLEDGE_BACKGROUND_YIELD_MS', 2_000),
    knowledgeQueryTerms: int(env, 'ACC_KNOWLEDGE_QUERY_TERMS', 32),
    knowledgeCandidatePool: int(env, 'ACC_KNOWLEDGE_CANDIDATE_POOL', 300),
    knowledgeHitsPerFile: int(env, 'ACC_KNOWLEDGE_HITS_PER_FILE', 1),
    knowledgeNameWeight: fraction(env, 'ACC_KNOWLEDGE_NAME_WEIGHT', 0.5),
    knowledgeStrongCoverage: fraction(env, 'ACC_KNOWLEDGE_STRONG_COVERAGE', 0.5),
    knowledgeSizeExponent: fraction(env, 'ACC_KNOWLEDGE_SIZE_EXPONENT', 0.5),
    skillRecommendMinScore: fraction(env, 'ACC_SKILL_RECOMMEND_MIN_SCORE', 0.74),
    skillRecommendRelative: fraction(env, 'ACC_SKILL_RECOMMEND_RELATIVE', 0.25),
    skillStageBoost: fraction(env, 'ACC_SKILL_STAGE_BOOST', 0.15),
    skillSimilarity: fraction(env, 'ACC_SKILL_SIMILARITY', 0.7),
    skillGlossaryWeight: fraction(env, 'ACC_SKILL_GLOSSARY_WEIGHT', 0.8),
  };
}
