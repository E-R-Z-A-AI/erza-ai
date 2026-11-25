import path from 'node:path';
import { flag, int, fraction, list, type ConfigContext } from './parse.ts';

export interface DocumentsConfig {
  documentsDir: string;
  documentsTypes: string[];
  documentsSoftwareTypes: string[];
  documentsDocling: string;
  documentsDoclingTimeoutMs: number;
  documentsDoclingBatch: number;
  documentsPdftotext: string;
  documentsLayerAgreement: number;
  documentsMaxFileBytes: number;
  documentsMaxFiles: number;
  documentsChunkChars: number;
  documentsNgram: number;
  documentsEmbedUrl: string;
  documentsEmbedModel: string;
  documentsEmbedBatch: number;
  documentsEmbedTimeoutMs: number;
  documentsRerank: boolean;
  documentsRerankModel: string;
  documentsRerankDtype: string;
  documentsRerankDevice: string;
  documentsRerankTokens: number;
  documentsRerankPool: number;
  documentsRerankChars: number;
  documentsModelsDir: string;
  documentsSearchLimit: number;
  documentsAnswerChunks: number;
  documentsAnswerMaxTokens: number;
  documentsAnswerPrompt: string;
}

export function documentsConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): DocumentsConfig {
  return {
    documentsDir: env.ACC_DOCUMENTS_DIR ?? path.join(dataDir, 'documents'),
    documentsTypes: list(env.ACC_DOCUMENTS_TYPES ?? 'pdf,docx,pptx,xlsx,html,htm,md,txt,png,jpg,jpeg,tif,tiff'),
    documentsSoftwareTypes: list(env.ACC_DOCUMENTS_SOFTWARE_TYPES ?? 'pdf,docx,pptx,xlsx'),
    documentsDocling: env.ACC_DOCUMENTS_DOCLING || 'docling',
    documentsDoclingTimeoutMs: int(env, 'ACC_DOCUMENTS_DOCLING_TIMEOUT_MS', 1_800_000),
    documentsDoclingBatch: int(env, 'ACC_DOCUMENTS_DOCLING_BATCH', 8),
    documentsPdftotext: env.ACC_DOCUMENTS_PDFTOTEXT || 'pdftotext',
    documentsLayerAgreement: fraction(env, 'ACC_DOCUMENTS_LAYER_AGREEMENT', 0.5),
    documentsMaxFileBytes: int(env, 'ACC_DOCUMENTS_MAX_FILE_BYTES', 100_000_000),
    documentsMaxFiles: int(env, 'ACC_DOCUMENTS_MAX_FILES', 2_000),
    documentsChunkChars: int(env, 'ACC_DOCUMENTS_CHUNK_CHARS', 1_500),
    documentsNgram: int(env, 'ACC_DOCUMENTS_NGRAM', 3),
    documentsEmbedUrl: env.ACC_DOCUMENTS_EMBED_URL || 'http://127.0.0.1:11434',
    documentsEmbedModel: env.ACC_DOCUMENTS_EMBED_MODEL || 'bge-m3',
    documentsEmbedBatch: int(env, 'ACC_DOCUMENTS_EMBED_BATCH', 16),
    documentsEmbedTimeoutMs: int(env, 'ACC_DOCUMENTS_EMBED_TIMEOUT_MS', 300_000),
    documentsRerank: flag(env, 'ACC_DOCUMENTS_RERANK', false),
    documentsRerankModel: env.ACC_DOCUMENTS_RERANK_MODEL || 'onnx-community/bge-reranker-v2-m3-ONNX',
    documentsRerankDtype: env.ACC_DOCUMENTS_RERANK_DTYPE || 'auto',
    documentsRerankDevice: env.ACC_DOCUMENTS_RERANK_DEVICE || 'auto',
    documentsRerankTokens: int(env, 'ACC_DOCUMENTS_RERANK_TOKENS', 512),
    documentsRerankPool: int(env, 'ACC_DOCUMENTS_RERANK_POOL', 30),
    documentsRerankChars: int(env, 'ACC_DOCUMENTS_RERANK_CHARS', 2_000),
    documentsModelsDir: env.ACC_DOCUMENTS_MODELS_DIR ?? path.join(dataDir, 'models'),
    documentsSearchLimit: int(env, 'ACC_DOCUMENTS_SEARCH_LIMIT', 10),
    documentsAnswerChunks: int(env, 'ACC_DOCUMENTS_ANSWER_CHUNKS', 6),
    documentsAnswerMaxTokens: int(env, 'ACC_DOCUMENTS_ANSWER_MAX_TOKENS', 900),
    documentsAnswerPrompt: env.ACC_DOCUMENTS_ANSWER_PROMPT ?? 'Answer the question from the numbered passages only. After every sentence that uses a passage, put its number in square brackets, such as [2]. If the passages do not hold the answer, say so in one sentence and cite nothing. Answer in the language of the question. No preamble.',
  };
}
