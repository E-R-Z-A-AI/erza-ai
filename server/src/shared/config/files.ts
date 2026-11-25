import path from 'node:path';
import { flag, int, list, type ConfigContext } from './parse.ts';

export interface FilesConfig {
  workflowFiles: boolean;
  filesDir: string;
  filesTypes: string[];
  filesMaxBytes: number;
  filesMaxTotalBytes: number;
  filesMaxPerRun: number;
  filesRetentionHours: number;
  filesSweepMinutes: number;
  filesParseTimeoutMs: number;
  filesParseMemoryMb: number;
  filesParseOutputChars: number;
  filesExtractChars: number;
  filesPdfMaxPages: number;
  filesPdfMinPageChars: number;
  filesMaxInflatedBytes: number;
  filesMaxZipEntries: number;
  filesLabelChars: number;
  filesWriteDir: string;
  filesProtectedDirs: string[];
  filesIngestDir: string;
  filesIngestWaitMs: number;
  filesAttachMax: number;
  filesAttachImageBytes: number;
  filesAttachTextChars: number;
  filesTranscribeLanguage: string;
}

export function filesConfig(env: NodeJS.ProcessEnv, ctx: ConfigContext): FilesConfig {
  return {
    workflowFiles: flag(env, 'ACC_WORKFLOW_FILES', false),
    filesDir: env.ACC_FILES_DIR || path.join(ctx.dataDir, 'files'),
    filesTypes: list(env.ACC_FILES_TYPES ?? 'pdf,docx,xlsx,pptx,html,md,txt,csv,json,png,jpg,jpeg,gif,webp,tiff,mp3,wav,m4a,ogg,flac').map((t) => t.toLowerCase()),
    filesMaxBytes: int(env, 'ACC_FILES_MAX_BYTES', 26_214_400, 1),
    filesMaxTotalBytes: int(env, 'ACC_FILES_MAX_TOTAL_BYTES', 2_147_483_648, 1),
    filesMaxPerRun: int(env, 'ACC_FILES_MAX_PER_RUN', 50, 1),
    filesRetentionHours: int(env, 'ACC_FILES_RETENTION_HOURS', 168, 1),
    filesSweepMinutes: int(env, 'ACC_FILES_SWEEP_MINUTES', 60, 1),
    filesParseTimeoutMs: int(env, 'ACC_FILES_PARSE_TIMEOUT_MS', 30_000, 100),
    filesParseMemoryMb: int(env, 'ACC_FILES_PARSE_MEMORY_MB', 512, 16),
    filesParseOutputChars: int(env, 'ACC_FILES_PARSE_OUTPUT_CHARS', 2_000_000, 1_000),
    filesExtractChars: int(env, 'ACC_FILES_EXTRACT_CHARS', 200_000, 100),
    filesPdfMaxPages: int(env, 'ACC_FILES_PDF_MAX_PAGES', 300, 1),
    filesPdfMinPageChars: int(env, 'ACC_FILES_PDF_MIN_PAGE_CHARS', 20, 0),
    filesMaxInflatedBytes: int(env, 'ACC_FILES_MAX_INFLATED_BYTES', 64_000_000, 1),
    filesMaxZipEntries: int(env, 'ACC_FILES_MAX_ZIP_ENTRIES', 2_000, 1),
    filesLabelChars: int(env, 'ACC_FILES_LABEL_CHARS', 120, 10),
    filesWriteDir: env.ACC_FILES_WRITE_DIR || 'erza-output',
    filesProtectedDirs: list(env.ACC_FILES_PROTECTED_DIRS ?? '.git,.agents,.claude,node_modules'),
    filesIngestDir: env.ACC_FILES_INGEST_DIR || 'ingested',
    filesIngestWaitMs: int(env, 'ACC_FILES_INGEST_WAIT_MS', 120_000, 0),
    filesAttachMax: int(env, 'ACC_FILES_ATTACH_MAX', 5, 1),
    filesAttachImageBytes: int(env, 'ACC_FILES_ATTACH_IMAGE_BYTES', 5_242_880, 1),
    filesAttachTextChars: int(env, 'ACC_FILES_ATTACH_TEXT_CHARS', 100_000, 100),
    filesTranscribeLanguage: env.ACC_FILES_TRANSCRIBE_LANGUAGE || 'auto',
  };
}
