import fs from 'node:fs';
import path from 'node:path';
import type { PackSource } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { quarantineReason } from './quarantine.ts';

const HTTPS_ONLY = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always'];
// No stored credentials and no login window: a repository that needs one fails instead of asking.
const NO_CREDENTIALS = ['-c', 'credential.helper=', '-c', 'core.askPass='];

async function git(config: Config, cwd: string, args: string[], outputLimitChars = config.packGitOutputChars): Promise<string> {
  const r = await runProcess(config.git, [...NO_CREDENTIALS, ...args], {
    cwd, timeoutMs: config.packFetchTimeoutMs, outputLimitChars,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' },
  });
  if (r.outcome !== 'exited' || r.exitCode !== 0) throw new Error(`git ${args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c')} failed (${r.outcome === 'exited' ? `exit ${r.exitCode}` : r.outcome}): ${(r.stderr || r.error || '').trim().slice(0, 500)}`);
  return r.stdout.trim();
}

export const headOf = (config: Config, dir: string): Promise<string> => git(config, dir, ['rev-parse', 'HEAD']);

// The commit a branch or tag points at now; an annotated tag gives the commit under it.
export async function resolveRef(config: Config, repo: string, ref: string): Promise<string | null> {
  fs.mkdirSync(config.packStagingDir, { recursive: true });
  const lines = (await git(config, config.packStagingDir, [...HTTPS_ONLY, 'ls-remote', repo, ref || 'HEAD'])).split('\n').filter(Boolean).map((l) => l.split('\t'));
  const pick = (name: string) => lines.find(([, n]) => n === name)?.[0];
  const commit = ref
    ? pick(`refs/tags/${ref}^{}`) ?? pick(`${ref}^{}`) ?? pick(`refs/heads/${ref}`) ?? pick(`refs/tags/${ref}`) ?? pick(ref)
    : pick('HEAD');
  return commit ?? null;
}

// One commit, no blobs until checkout: no template (so no hooks), https only.
export async function fetchCommit(config: Config, repo: string, commit: string, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  await git(config, dir, ['init', '-q', '--template=', '.']);
  await git(config, dir, [...HTTPS_ONLY, 'fetch', '-q', '--no-tags', '--depth', '1', '--filter=blob:none', repo, commit]);
}

export const listFiles = async (config: Config, dir: string): Promise<string[]> => (await git(config, dir, ['ls-tree', '-r', '--name-only', '-z', 'FETCH_HEAD'], config.packListOutputChars)).split('\0').filter(Boolean);

// Entries of the pinned commit that are links, under the given folders; a link is never followed or written as one.
export async function linksIn(config: Config, dir: string, folders: string[]): Promise<string[]> {
  const rows = (await git(config, dir, ['ls-tree', '-r', '-z', 'FETCH_HEAD', '--', ...folders])).split('\0').filter(Boolean);
  return rows.filter((r) => r.startsWith('120000 ')).map((r) => r.slice(r.indexOf('\t') + 1));
}

export async function treesOf(config: Config, dir: string, folders: string[]): Promise<string[]> {
  if (!folders.length) return [];
  return (await git(config, dir, ['rev-parse', ...folders.map((f) => `FETCH_HEAD:${f}`)])).split('\n');
}

// Only the files the patterns name are written, links as plain files.
export async function checkoutOnly(config: Config, dir: string, patterns: string[]): Promise<void> {
  fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'info', 'sparse-checkout'), `${patterns.join('\n')}\n`, 'utf8');
  await git(config, dir, ['-c', 'core.sparseCheckout=true', '-c', 'core.symlinks=false', ...HTTPS_ONLY, 'checkout', '-q', '--detach', 'FETCH_HEAD']);
}

export function checkFileCap(config: Config, repo: string, count: number): void {
  if (count > config.packRepoFileLimit) throw new Error(`${repo} holds ${count} files, more than the ${config.packRepoFileLimit} allowed (ACC_PACK_REPO_FILE_LIMIT).`);
}

export function checkByteCap(config: Config, repo: string, dir: string): void {
  let total = 0;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else total += fs.lstatSync(full).size;
    }
  };
  walk(dir);
  if (total > config.packBytesLimit) throw new Error(`${repo} would write ${total} bytes, more than the ${config.packBytesLimit} allowed (ACC_PACK_BYTES_LIMIT).`);
}

// Scripts stay out of the checkout unless the person turned them on for that skill.
export const skillPatterns = (source: PackSource): string[] => [
  ...source.skills.flatMap((s) => [`/${s.path}/`, ...(s.scripts ? [] : [`!/${s.path}/scripts/`])]),
  ...(source.licenseFile ? [`/${source.licenseFile}`] : []),
];

// Only the pinned commit and only the listed folders; nothing in them is run.
export async function fetchPinned(config: Config, source: PackSource, dir: string): Promise<void> {
  await fetchCommit(config, source.repo, source.commit, dir);
  const listed = await listFiles(config, dir);
  checkFileCap(config, source.repo, listed.length);
  const folders = source.skills.map((s) => s.path);
  const missing = folders.find((f) => !listed.includes(`${f}/SKILL.md`));
  if (missing) throw new Error(`${source.repo} at ${source.commit.slice(0, 12)} has no ${missing}/SKILL.md.`);
  const links = await linksIn(config, dir, folders);
  if (links.length) throw new Error(`${source.repo} holds symbolic links (${links.slice(0, 3).join(', ')}). Skills with links are not imported.`);
  const trees = await treesOf(config, dir, folders);
  source.skills.forEach((s, i) => {
    if (s.tree && s.tree !== trees[i]) throw new Error(`${source.repo}: ${s.path} is not the folder that was pinned (tree ${trees[i]?.slice(0, 12)}, expected ${s.tree.slice(0, 12)}).`);
  });
  await checkoutOnly(config, dir, skillPatterns(source));
  const head = await headOf(config, dir);
  if (head !== source.commit) throw new Error(`${source.repo}: checked out ${head}, not the pinned ${source.commit}.`);
  checkByteCap(config, source.repo, dir);
  for (const s of source.skills) {
    const file = path.join(dir, s.path, 'SKILL.md');
    if (!fs.existsSync(file)) throw new Error(`${source.repo} at ${source.commit.slice(0, 12)} has no ${s.path}/SKILL.md.`);
    const why = quarantineReason(config, fs.readFileSync(file, 'utf8'));
    if (why) throw new Error(`${s.path}/SKILL.md is quarantined: ${why}`);
  }
}
