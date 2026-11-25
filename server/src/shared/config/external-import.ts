import { flag, int } from './parse.ts';

export interface ExternalImportConfig {
  externalImport: boolean;
  externalImportBytes: number;
  externalImportNodes: number;
  externalImportExprChars: number;
  externalImportExprDepth: number;
  externalImportCodeLevel: number;
  externalImportReportNotes: number;
  externalImportMs: number;
}

export function externalImportConfig(env: NodeJS.ProcessEnv): ExternalImportConfig {
  return {
    externalImport: flag(env, 'ACC_WORKFLOW_EXTERNAL_IMPORT', true),
    externalImportBytes: int(env, 'ACC_EXTERNAL_IMPORT_BYTES', 2_000_000),
    externalImportNodes: int(env, 'ACC_EXTERNAL_IMPORT_NODES', 300),
    externalImportExprChars: int(env, 'ACC_EXTERNAL_IMPORT_EXPR_CHARS', 2_000),
    externalImportExprDepth: int(env, 'ACC_EXTERNAL_IMPORT_EXPR_DEPTH', 24),
    externalImportCodeLevel: Math.min(3, int(env, 'ACC_EXTERNAL_IMPORT_CODE_LEVEL', 3)),
    externalImportReportNotes: int(env, 'ACC_EXTERNAL_IMPORT_REPORT_NOTES', 20),
    externalImportMs: int(env, 'ACC_EXTERNAL_IMPORT_MS', 5_000, 100),
  };
}
