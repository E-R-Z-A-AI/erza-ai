import path from 'node:path';
import { TASK_KINDS, type TaskKind, RISK_FLAGS, type RiskFlagKind } from '../../../../contracts/api.ts';
import { flag, int, fraction, list, type ConfigContext } from './parse.ts';

export interface AssistantConfig {
  assistantThreshold: number;
  assistantTimeoutMs: number;
  assistantAnswerTimeoutMs: number;
  assistantSubscriptionTimeoutMs: number;
  assistantWarmWaitMs: number;
  assistantRouteMaxTokens: number;
  assistantAnswerMaxTokens: number;
  assistantTextChars: number;
  assistantHistoryTurns: number;
  assistantKnowledgeHits: number;
  assistantPortfolioLimit: number;
  assistantTargetLimit: number;
  assistantProposalTtlMs: number;
  assistantProposalLimit: number;
  assistantShadow: boolean;
  decisionsThreshold: number;
  decisionsTimeoutMs: number;
  decisionsMaxCandidates: number;
  assistantProvider: string;
  autoOrder: string[];
  autoLocal: boolean;
  autoLocalKinds: TaskKind[];
  autoLocalModels: string[];
  autoLocalMaxChars: number;
  autoDecisionTtlMs: number;
  taxonomyFile: string;
  taxonomyUserFile: string;
  pointerMaxItems: number;
  pointerMinWordLength: number;
  mcpNarrowing: boolean;
  taskLog: boolean;
  taskLogFile: string;
  taskLogMaxBytes: number;
  autoAccountCacheMs: number;
  autoAccountWaitMs: number;
  autoLimitHoldMs: number;
  autoWords: Record<WordKind, string[]>;
  riskWords: Record<RiskFlagKind, string[]>;
  autoConfirmWaitMs: number;
}

function taskKinds(raw: string): TaskKind[] {
  const values = list(raw);
  const unknown = values.filter((v) => !(TASK_KINDS as readonly string[]).includes(v));
  if (unknown.length) throw new Error(`ACC_AUTO_LOCAL_KINDS must list task kinds from ${TASK_KINDS.join(', ')}, got '${unknown.join(', ')}'`);
  return values as TaskKind[];
}


// question words count only as the first word; the others anywhere. Read in this order, so a request to change wins.
export const WORD_KINDS = ['question', 'change', 'research', 'review', 'plan', 'write', 'summary'] as const;
export type WordKind = (typeof WORD_KINDS)[number];
const AUTO_WORDS: Record<WordKind, [key: string, words: string]> = {
  question: ['ACC_AUTO_WORDS_QUESTION', 'what,whats,why,how,where,which,who,when,is,are,does,explain,ما,ماذا,لماذا,كيف,أين,اين,هل,متى,اشرح'],
  change: ['ACC_AUTO_WORDS_CHANGE', 'fix,implement,add,refactor,rename,update,change,edit,remove,delete,migrate,create,install,upgrade,patch,debug,أصلح,اصلح,عدل,عدّل,أضف,اضف,نفذ,نفّذ,احذف,غير,غيّر,حدث,حدّث,أنشئ,انشئ'],
  research: ['ACC_AUTO_WORDS_RESEARCH', 'research,compare,latest,search,investigate,benchmark,ابحث,قارن,بحث'],
  review: ['ACC_AUTO_WORDS_REVIEW', 'review,audit,critique,inspect,راجع,مراجعة,دقق,افحص'],
  plan: ['ACC_AUTO_WORDS_PLAN', 'plan,design,architecture,approach,outline,roadmap,خطة,خطط,صمم,تصميم'],
  write: ['ACC_AUTO_WORDS_WRITE', 'write,draft,compose,email,letter,proposal,article,report,اكتب,صغ,مسودة,رسالة,مقال,تقرير'],
  summary: ['ACC_AUTO_WORDS_SUMMARY', 'summarize,summarise,summary,tldr,translate,rewrite,shorten,paraphrase,لخص,لخّص,ملخص,ترجم'],
};

const RISK_WORDS: Record<RiskFlagKind, [key: string, words: string]> = {
  deletion: ['ACC_RISK_WORDS_DELETION', 'delete,remove,drop,wipe,erase,purge,truncate,destroy,reset,احذف,امسح,حذف,مسح,شيل'],
  money: ['ACC_RISK_WORDS_MONEY', 'payment,payments,pay,billing,invoice,invoices,charge,refund,stripe,paypal,subscription,pricing,دفع,فاتورة,فواتير,اشتراك,سعر,اسعار'],
  secrets: ['ACC_RISK_WORDS_SECRETS', 'password,passwords,secret,secrets,token,tokens,credential,credentials,apikey,env,ssh,certificate,كلمة,توكن,سر,اسرار'],
  production: ['ACC_RISK_WORDS_PRODUCTION', 'production,prod,deploy,deployment,release,publish,push,migration,database,انشر,نشر,ارفع,قاعدة'],
  'sends-out': ['ACC_RISK_WORDS_SENDS_OUT', 'email,send,post,tweet,upload,share,ارسل,أرسل,ابعث,شارك'],
};

export function assistantConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): AssistantConfig {
  return {
    // shortcut: placeholder, not yet measured; set it from tests/integration/router-eval.test.ts (ACC_EVAL_ROUTER=1).
    assistantThreshold: fraction(env, 'ACC_ASSISTANT_THRESHOLD', 0.7),
    assistantTimeoutMs: int(env, 'ACC_ASSISTANT_TIMEOUT_MS', 30_000),
    assistantAnswerTimeoutMs: int(env, 'ACC_ASSISTANT_ANSWER_TIMEOUT_MS', 90_000),
    assistantSubscriptionTimeoutMs: int(env, 'ACC_ASSISTANT_SUBSCRIPTION_TIMEOUT_MS', 60_000),
    assistantWarmWaitMs: int(env, 'ACC_ASSISTANT_WARM_WAIT_MS', 90_000, 0),
    assistantRouteMaxTokens: int(env, 'ACC_ASSISTANT_ROUTE_MAX_TOKENS', 200),
    assistantAnswerMaxTokens: int(env, 'ACC_ASSISTANT_ANSWER_MAX_TOKENS', 600),
    assistantTextChars: int(env, 'ACC_ASSISTANT_TEXT_CHARS', 2_000),
    assistantHistoryTurns: int(env, 'ACC_ASSISTANT_HISTORY_TURNS', 4),
    assistantKnowledgeHits: int(env, 'ACC_ASSISTANT_KNOWLEDGE_HITS', 4),
    assistantPortfolioLimit: int(env, 'ACC_ASSISTANT_PORTFOLIO_LIMIT', 60),
    assistantTargetLimit: int(env, 'ACC_ASSISTANT_TARGET_LIMIT', 200),
    assistantProposalTtlMs: int(env, 'ACC_ASSISTANT_PROPOSAL_TTL_MS', 600_000),
    assistantProposalLimit: int(env, 'ACC_ASSISTANT_PROPOSAL_LIMIT', 100),
    assistantShadow: flag(env, 'ACC_ASSISTANT_SHADOW', false),
    // shortcut: placeholder until measured against the Decisions model in use.
    decisionsThreshold: fraction(env, 'ACC_DECISIONS_THRESHOLD', 0.7),
    decisionsTimeoutMs: int(env, 'ACC_DECISIONS_TIMEOUT_MS', 8_000),
    decisionsMaxCandidates: int(env, 'ACC_DECISIONS_MAX_CANDIDATES', 40),
    assistantProvider: env.ACC_ASSISTANT_PROVIDER ?? '',
    // 'local' stands for the local models Auto may use, fastest tested first.
    autoOrder: list(env.ACC_AUTO_ORDER ?? 'claude,codex,local'),
    autoLocal: flag(env, 'ACC_AUTO_LOCAL', false),
    autoLocalKinds: taskKinds(env.ACC_AUTO_LOCAL_KINDS ?? 'question'),
    autoLocalModels: list(env.ACC_AUTO_LOCAL_MODELS),
    autoLocalMaxChars: int(env, 'ACC_AUTO_LOCAL_MAX_CHARS', 1_500),
    autoDecisionTtlMs: int(env, 'ACC_AUTO_DECISION_TTL_MS', 1_800_000),
    taxonomyFile: env.ACC_TAXONOMY_FILE ?? path.resolve(import.meta.dirname, '../../features/routing/taxonomy.json'),
    taxonomyUserFile: env.ACC_TAXONOMY_USER_FILE ?? path.join(dataDir, 'taxonomy.json'),
    pointerMaxItems: int(env, 'ACC_POINTER_MAX_ITEMS', 3),
    pointerMinWordLength: int(env, 'ACC_POINTER_MIN_WORD_LENGTH', 4),
    mcpNarrowing: flag(env, 'ACC_MCP_NARROWING', true),
    taskLog: flag(env, 'ACC_TASK_LOG', true),
    taskLogFile: env.ACC_TASK_LOG_FILE ?? 'task-log.jsonl',
    taskLogMaxBytes: int(env, 'ACC_TASK_LOG_MAX_BYTES', 20_000_000),
    autoAccountCacheMs: int(env, 'ACC_AUTO_ACCOUNT_CACHE_MS', 300_000),
    // A first account read starts the runtime; measured at 2 s for Codex and 7 s for Claude Code.
    autoAccountWaitMs: int(env, 'ACC_AUTO_ACCOUNT_WAIT_MS', 10_000),
    // shortcut: assumed from Claude's five-hour window when a limit message names no end; parse more formats if they appear.
    autoLimitHoldMs: int(env, 'ACC_AUTO_LIMIT_HOLD_MS', 18_000_000),
    autoWords: Object.fromEntries(WORD_KINDS.map((k) => [k, list(env[AUTO_WORDS[k][0]] ?? AUTO_WORDS[k][1]).map((w) => w.toLowerCase())])) as Record<WordKind, string[]>,
    riskWords: Object.fromEntries(RISK_FLAGS.map((k) => [k, list(env[RISK_WORDS[k][0]] ?? RISK_WORDS[k][1]).map((w) => w.toLowerCase())])) as Record<RiskFlagKind, string[]>,
    // 0: a proposal always waits for the person.
    autoConfirmWaitMs: int(env, 'ACC_AUTO_CONFIRM_WAIT_MS', 120_000, 0),
  };
}
