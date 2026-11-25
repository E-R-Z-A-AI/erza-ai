import os from 'node:os';
import path from 'node:path';
import { int } from './parse.ts';

export interface ProjectsConfig {
  folderListLimit: number;
  placementProjectsMax: number;
  projectNameChars: number;
  projectFieldChars: number;
  projectItemLimit: number;
  skillRoots: string[];
  pluginManifest: string;
  skillHeadChars: number;
  skillCacheMs: number;
  skillFileLimit: number;
  pageSize: number;
  claudeConfigPath: string;
  userClaudeMd: string;
  userMcpName: string;
  userHarnessTimeoutMs: number;
  projectGitTimeoutMs: number;
  projectGitOutputChars: number;
  claudeProjectsDir: string;
  codexSessionsDir: string;
}

export function projectsConfig(env: NodeJS.ProcessEnv): ProjectsConfig {
  return {
    folderListLimit: int(env, 'ACC_FOLDER_LIST_LIMIT', 500),
    placementProjectsMax: int(env, 'ACC_PLACEMENT_PROJECTS_MAX', 200),
    projectNameChars: int(env, 'ACC_PROJECT_NAME_CHARS', 120),
    projectFieldChars: int(env, 'ACC_PROJECT_FIELD_CHARS', 4_000),
    projectItemLimit: int(env, 'ACC_PROJECT_ITEM_LIMIT', 500),
    skillRoots: env.ACC_SKILL_ROOTS !== undefined ? env.ACC_SKILL_ROOTS.split(path.delimiter).filter(Boolean) : ['.claude', '.agents', '.codex'].map((d) => path.join(os.homedir(), d, 'skills')),
    pluginManifest: env.ACC_PLUGIN_MANIFEST ?? path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json'),
    skillHeadChars: int(env, 'ACC_SKILL_HEAD_CHARS', 8_000),
    skillCacheMs: int(env, 'ACC_SKILL_CACHE_MS', 30_000),
    skillFileLimit: int(env, 'ACC_SKILL_FILE_LIMIT', 200),
    pageSize: int(env, 'ACC_PAGE_SIZE', 50),
    claudeConfigPath: env.ACC_CLAUDE_CONFIG ?? path.join(os.homedir(), '.claude.json'),
    userClaudeMd: env.ACC_USER_CLAUDE_MD ?? path.join(os.homedir(), '.claude', 'CLAUDE.md'),
    userMcpName: env.ACC_USER_MCP_NAME || 'erza',
    userHarnessTimeoutMs: int(env, 'ACC_USER_HARNESS_TIMEOUT_MS', 30_000),
    projectGitTimeoutMs: int(env, 'ACC_PROJECT_GIT_TIMEOUT_MS', 15_000),
    projectGitOutputChars: int(env, 'ACC_PROJECT_GIT_OUTPUT_CHARS', 100_000),
    claudeProjectsDir: env.ACC_CLAUDE_PROJECTS_DIR ?? path.join(os.homedir(), '.claude', 'projects'),
    codexSessionsDir: env.ACC_CODEX_SESSIONS_DIR ?? path.join(os.homedir(), '.codex', 'sessions'),
  };
}
