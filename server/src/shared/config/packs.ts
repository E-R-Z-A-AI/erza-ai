import path from 'node:path';
import { flag, int, fraction, list, type ConfigContext } from './parse.ts';

export interface PacksConfig {
  packsDir: string;
  packManifestDir: string;
  packFetchTimeoutMs: number;
  packGitOutputChars: number;
  packListOutputChars: number;
  packStagingDir: string;
  packRepoFileLimit: number;
  packBytesLimit: number;
  overlapSimilarity: number;
  overlapCommonShare: number;
  overlapGroupLimit: number;
  nodePath: string;
  erzaToolsServer: string;
  erzaToolsDefault: boolean;
  erzaToolsAlwaysLoad: boolean;
  erzaToolsAllowed: string[];
}

export function packsConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): PacksConfig {
  return {
    packsDir: env.ACC_PACKS_DIR ?? path.join(dataDir, 'packs'),
    packManifestDir: env.ACC_PACK_MANIFEST_DIR ?? path.resolve(import.meta.dirname, '../../features/packs/manifests'),
    packFetchTimeoutMs: int(env, 'ACC_PACK_FETCH_TIMEOUT_MS', 180_000),
    packGitOutputChars: int(env, 'ACC_PACK_GIT_OUTPUT_CHARS', 20_000),
    packListOutputChars: int(env, 'ACC_PACK_LIST_OUTPUT_CHARS', 4_000_000),
    packStagingDir: env.ACC_PACK_STAGING_DIR ?? path.join(dataDir, 'pack-staging'),
    packRepoFileLimit: int(env, 'ACC_PACK_REPO_FILE_LIMIT', 20_000),
    packBytesLimit: int(env, 'ACC_PACK_BYTES_LIMIT', 50_000_000),
    overlapSimilarity: fraction(env, 'ACC_OVERLAP_SIMILARITY', 0.5),
    overlapCommonShare: fraction(env, 'ACC_OVERLAP_COMMON_SHARE', 0.1),
    overlapGroupLimit: int(env, 'ACC_OVERLAP_GROUP_LIMIT', 100),
    nodePath: env.ACC_NODE_PATH ?? process.execPath,
    erzaToolsServer: env.ACC_ERZA_TOOLS_SERVER ?? path.resolve(import.meta.dirname, '../../../../mcp-server/erza-tools.ts'),
    erzaToolsDefault: flag(env, 'ACC_ERZA_TOOLS_DEFAULT', true),
    erzaToolsAlwaysLoad: flag(env, 'ACC_ERZA_TOOLS_ALWAYS_LOAD', true),
    erzaToolsAllowed: list(env.ACC_ERZA_TOOLS_ALLOWED ?? 'knowledge_search,related_files,impact,file_outline,recall_memory,session_search,record_decision,graph_overview,graph_find,graph_neighbours,graph_path'),
  };
}
