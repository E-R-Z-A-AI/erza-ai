import path from 'node:path';
import { int, type ConfigContext } from './parse.ts';

export interface WorkflowExportConfig {
  workflowExportDir: string;
  workflowExportFileBytes: number;
  workflowImportZipBytes: number;
  workflowImportZipFiles: number;
  workflowImportUnpackedBytes: number;
}

export function workflowExportConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): WorkflowExportConfig {
  return {
    workflowExportDir: env.ACC_WORKFLOW_EXPORT_DIR ?? path.join(dataDir, 'workflow-exports'),
    workflowExportFileBytes: int(env, 'ACC_WORKFLOW_EXPORT_FILE_BYTES', 1_000_000),
    workflowImportZipBytes: int(env, 'ACC_WORKFLOW_IMPORT_ZIP_BYTES', 5_000_000, 1_000),
    workflowImportZipFiles: int(env, 'ACC_WORKFLOW_IMPORT_ZIP_FILES', 200, 1),
    workflowImportUnpackedBytes: int(env, 'ACC_WORKFLOW_IMPORT_UNPACKED_BYTES', 20_000_000, 1_000),
  };
}
