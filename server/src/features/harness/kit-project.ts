import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FileResponse, KitCommit, KitFile, KitState } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { PathError, readText, resolveInside } from '../../shared/paths.ts';
import { runProcess } from '../../shared/process.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { HttpError } from '../../shared/http.ts';
import { detectHarness } from './workflow.ts';

// What the kit installs or a repository fills in for it; anything else in .claude/ belongs to the person.
const KIT_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.claude/settings.json', '.claude/README.md', '.claude/harness-kit.version'];
const KIT_DIRS = ['.agents', '.codex', '.claude/commands', '.claude/hooks', '.claude/scripts', '.claude/skills/harness-kit'];
const FIELD = '\x1f';

export function isKitPath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.includes('\\') || rel.includes('\0')) return false;
  if (rel.split('/').some((part) => part === '' || part === '.' || part === '..')) return false;
  return KIT_FILES.includes(rel) || KIT_DIRS.some((dir) => rel.startsWith(`${dir}/`));
}

function walk(root: string, rel: string, out: string[], limit: number): void {
  const full = path.join(root, rel);
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(full, { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length > limit) return;
    const child = `${rel}/${e.name}`;
    // A link could point anywhere on the machine, so it is never followed or listed.
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) walk(root, child, out, limit);
    else if (e.isFile()) out.push(child);
  }
}

function fileOf(root: string, rel: string): KitFile {
  const bytes = fs.readFileSync(path.join(root, rel));
  return { path: rel, bytes: bytes.length, sha: crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12) };
}

async function git(config: Config, root: string, args: string[]): Promise<string | null> {
  const r = await runProcess(config.git, ['-C', root, ...args], { cwd: root, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars });
  return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout : null;
}

function scopeCount(root: string): number | null {
  try {
    const scopes = (JSON.parse(fs.readFileSync(path.join(root, '.agents/harness/scopes.json'), 'utf8')) as { scopes?: unknown }).scopes;
    return Array.isArray(scopes) ? scopes.length : null;
  } catch { return null; }
}

export async function kitState(config: Config, root: string): Promise<KitState> {
  const detection = detectHarness(root);
  const found: string[] = KIT_FILES.filter((f) => fs.existsSync(path.join(root, f)) && !fs.lstatSync(path.join(root, f)).isSymbolicLink());
  for (const dir of KIT_DIRS) walk(root, dir, found, config.kitFileLimit);
  const listed = found.filter(isKitPath).sort().slice(0, config.kitFileLimit);
  const isRepo = fs.existsSync(path.join(root, '.git'));
  const log = isRepo ? await git(config, root, ['log', `-n${config.kitLogCommits}`, `--format=%h${FIELD}%ad${FIELD}%s`, '--date=iso-strict', '--', ...KIT_FILES, ...KIT_DIRS]) : null;
  const history: KitCommit[] = (log ?? '').split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, date, subject] = line.split(FIELD);
    return { hash, date, subject: subject ?? '' };
  });
  // --git-path follows core.hooksPath, so a hook kept in a shared folder is found too. Kit 2.0 installs commit-msg (it
  // reads the message for Approved-by: and Check: lines); earlier kits installed pre-commit.
  let hookText = '';
  for (const name of ['commit-msg', 'pre-commit']) {
    const hook = isRepo ? (await git(config, root, ['rev-parse', '--git-path', `hooks/${name}`]))?.trim() : null;
    hookText += hook ? `${readText(root, path.resolve(root, hook), config.fileLimitChars) ?? ''}\n` : '';
  }
  return {
    layout: detection.layout,
    stamp: detection.version?.split(/\s+/)[0] ?? null,
    installedOn: detection.version?.split(/\s+/)[1] ?? null,
    files: listed.map((f) => fileOf(root, f)),
    truncated: found.length > config.kitFileLimit,
    scopes: detection.layout === 'none' ? null : scopeCount(root),
    commitCheck: /agent-harness-kit commit-check|workflow\.ps1/i.test(hookText),
    history,
  };
}

export function readKitFile(config: Config, root: string, rel: string): FileResponse {
  if (!isKitPath(rel)) throw new PathError("Only the kit's own files in this project can be opened here.");
  // resolveInside refuses '..' and links that lead out; readText checks the real location again before reading.
  const text = readText(root, resolveInside(root, rel), config.fileLimitChars + 1);
  if (text === null) throw new HttpError('No such kit file in this project.', 404);
  const truncated = text.length > config.fileLimitChars;
  return { path: rel, ...redactSecrets(truncated ? text.slice(0, config.fileLimitChars) : text), truncated };
}
