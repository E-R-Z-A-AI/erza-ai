import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { runProcess, type ProcessResult } from '../../shared/process.ts';

export type StoreGit = (args: string[], o?: { outputLimitChars?: number }) => Promise<ProcessResult>;

export const ok = (r: ProcessResult): boolean => r.outcome === 'exited' && r.exitCode === 0;
export const said = (r: ProcessResult): string => (r.outcome === 'timeout' ? 'git did not finish in time' : (r.stderr || r.stdout || r.error || r.outcome).trim().split(/\r?\n/).slice(0, 4).join(' '));

// Unset text and filter so the bytes stored are the bytes on disk, whatever the project's .gitattributes say.
const ATTRIBUTES = '* -text -eol -filter -ident -working-tree-encoding\n';
const IDENTITY = { name: 'ERZA restore point', email: 'restore@erza.invalid' };

export const storeFile = (config: Config, ...parts: string[]): string => path.join(path.resolve(config.restoreDir), ...parts);

export async function ensureStore(config: Config): Promise<ProcessResult | null> {
  const dir = storeFile(config, 'objects.git');
  if (fs.existsSync(path.join(dir, 'HEAD'))) return null;
  fs.mkdirSync(dir, { recursive: true });
  const init = await runProcess(config.git, ['init', '--quiet', '--bare', '--template=', dir], { cwd: dir, timeoutMs: config.restoreGitTimeoutMs, outputLimitChars: config.restoreGitOutputChars, env: cleanEnv(config) });
  if (!ok(init)) return init;
  fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'info', 'attributes'), ATTRIBUTES);
  return null;
}

// Every GIT_* the bridge inherited is dropped: one naming another object store or index would redirect the snapshot.
function cleanEnv(config: Config): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: storeFile(config, 'no-global-config'), GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
}

export interface WorkTree { root: string; index: string; excludes: string }

// The project folder is only ever the work tree: its own .git, index, hooks and config are never read.
export function storeGit(config: Config, tree?: WorkTree): StoreGit {
  const dir = storeFile(config, 'objects.git');
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(config), GIT_DIR: dir, ...(tree ? { GIT_WORK_TREE: tree.root, GIT_INDEX_FILE: tree.index } : {}),
    GIT_AUTHOR_NAME: IDENTITY.name, GIT_AUTHOR_EMAIL: IDENTITY.email, GIT_COMMITTER_NAME: IDENTITY.name, GIT_COMMITTER_EMAIL: IDENTITY.email,
  };
  const flags = [
    '--literal-pathspecs', '-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
    '-c', 'core.longpaths=true', '-c', 'gc.auto=0', '-c', 'safe.directory=*', '-c', 'core.untrackedCache=false',
    '-c', `core.attributesFile=${path.join(dir, 'info', 'attributes')}`, ...(tree ? ['-c', `core.excludesFile=${tree.excludes}`] : []),
  ];
  return (args, o = {}) => runProcess(config.git, [...flags, ...args], { cwd: dir, env, timeoutMs: config.restoreGitTimeoutMs, outputLimitChars: o.outputLimitChars ?? config.restoreGitOutputChars });
}
