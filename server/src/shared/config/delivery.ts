import { fraction, int } from './parse.ts';

export interface DeliveryConfig {
  deliverySigningKeyName: string;
  deliveryNodeImage: string;
  deliveryExportKeepDays: number;
  deliveryPackMaxDocuments: number;
  deliveryPackMaxChunks: number;
  deliveryPackMaxBytes: number;
  deliveryPackMinScore: number;
  deliveryPackNgram: number;
  deliveryPackBm25K1: number;
  deliveryPackBm25B: number;
  deliveryEvalMinCases: number;
  deliveryRetrievalMinHitRate: number;
  deliveryAbuseCasesFile: string;
  deliveryLicenseFile: string;
  deliveryWidgetMaxBytes: number;
  deliveryEvalTimeoutMs: number;
  deliveryEvalMaxCases: number;
  deliveryPackMinSimilarity: number;
  deliveryUsagePullTimeoutMs: number;
  deliveryUsagePullBytes: number;
  deliveryFeedbackBytes: number;
  deliveryFeedbackMaxItems: number;
  deliveryFeedbackChars: number;
  deliveryNameChars: number;
}

export function deliveryConfig(env: NodeJS.ProcessEnv): DeliveryConfig {
  return {
    deliverySigningKeyName: env.ACC_DELIVERY_SIGNING_KEY_NAME || 'delivery-signing-key',
    deliveryNodeImage: env.ACC_DELIVERY_NODE_IMAGE ?? '',
    deliveryExportKeepDays: int(env, 'ACC_DELIVERY_EXPORT_KEEP_DAYS', 30),
    deliveryPackMaxDocuments: int(env, 'ACC_DELIVERY_PACK_MAX_DOCUMENTS', 500),
    deliveryPackMaxChunks: int(env, 'ACC_DELIVERY_PACK_MAX_CHUNKS', 20_000),
    deliveryPackMaxBytes: int(env, 'ACC_DELIVERY_PACK_MAX_BYTES', 100_000_000),
    deliveryPackMinScore: fraction(env, 'ACC_DELIVERY_PACK_MIN_SCORE', 0.1),
    deliveryPackNgram: int(env, 'ACC_DELIVERY_PACK_NGRAM', 3, 2),
    deliveryPackBm25K1: fraction(env, 'ACC_DELIVERY_PACK_BM25_K1', 1.2),
    deliveryPackBm25B: fraction(env, 'ACC_DELIVERY_PACK_BM25_B', 0.75),
    deliveryEvalMinCases: int(env, 'ACC_DELIVERY_EVAL_MIN_CASES', 10, 0),
    deliveryRetrievalMinHitRate: fraction(env, 'ACC_DELIVERY_RETRIEVAL_MIN_HIT_RATE', 0.8),
    deliveryAbuseCasesFile: env.ACC_DELIVERY_ABUSE_CASES_FILE ?? '',
    deliveryLicenseFile: env.ACC_DELIVERY_LICENSE_FILE ?? '',
    deliveryWidgetMaxBytes: int(env, 'ACC_DELIVERY_WIDGET_MAX_BYTES', 80_000, 1_000),
    deliveryEvalMaxCases: int(env, 'ACC_DELIVERY_EVAL_MAX_CASES', 500),
    deliveryEvalTimeoutMs: int(env, 'ACC_DELIVERY_EVAL_TIMEOUT_MS', 300_000, 1_000),
    deliveryPackMinSimilarity: fraction(env, 'ACC_DELIVERY_PACK_MIN_SIMILARITY', 0.5),
    deliveryUsagePullTimeoutMs: int(env, 'ACC_DELIVERY_USAGE_PULL_TIMEOUT_MS', 10_000, 100),
    deliveryUsagePullBytes: int(env, 'ACC_DELIVERY_USAGE_PULL_BYTES', 1_000_000, 1_000),
    deliveryFeedbackBytes: int(env, 'ACC_DELIVERY_FEEDBACK_BYTES', 2_000_000, 1_000),
    deliveryFeedbackMaxItems: int(env, 'ACC_DELIVERY_FEEDBACK_MAX_ITEMS', 2_000),
    deliveryFeedbackChars: int(env, 'ACC_DELIVERY_FEEDBACK_CHARS', 4_000, 100),
    deliveryNameChars: int(env, 'ACC_DELIVERY_NAME_CHARS', 120, 10),
  };
}
