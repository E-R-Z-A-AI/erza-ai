import type { BranchChanges, ChangedFile } from '../../../../contracts/changes.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { isSensitiveOnDisk } from '../artifacts/index.ts';

const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];
const REF = /^[A-Za-z0-9_][A-Za-z0-9_./@+-]*$/;

export const validRef = (config: Config, ref: string): boolean => ref.length <= config.evidenceChangesBranchChars && REF.test(ref) && !ref.includes('..');

type Run = (args: string[], limit?: number) => Promise<{ ok: boolean; stdout: string; truncated: boolean }>;

const runner = (config: Config, root: string): Run => async (args, limit = config.evidenceGitOutputChars) => {
  const r = await runProcess(config.git, ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', '-c', 'diff.ignoreSubmodules=all', ...args], { cwd: root, timeoutMs: config.evidenceGitTimeoutMs, outputLimitChars: limit });
  return { ok: r.outcome === 'exited' && r.exitCode === 0, stdout: r.stdout, truncated: r.truncated };
};

const lines = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const exists = async (run: Run, ref: string): Promise<boolean> => (await run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).ok;

async function detectBase(config: Config, run: Run): Promise<string | null> {
  const head = await run(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  const origin = head.ok ? head.stdout.trim() : '';
  if (origin && await exists(run, origin)) return origin;
  for (const name of config.evidenceChangesBases) if (await exists(run, name)) return name;
  return null;
}

const empty = (note: string, over: Partial<BranchChanges> = {}): BranchChanges => ({ branch: null, base: null, branches: [], files: [], hidden: false, truncated: false, note, ...over });

export async function readBranchChanges(config: Config, root: string, want: { branch?: string; base?: string }): Promise<BranchChanges> {
  const run = runner(config, root);
  if (!(await run(['rev-parse', '--is-inside-work-tree'])).ok) return empty('This project is not a git repository, so there is no branch to compare.');
  const [list, current] = await Promise.all([
    run(['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', `--count=${config.evidenceChangesBranches}`, 'refs/heads']),
    run(['symbolic-ref', '--quiet', '--short', 'HEAD']),
  ]);
  const branches = lines(list.stdout);
  const branch = want.branch ?? (current.ok ? current.stdout.trim() : '');
  if (!branch) return empty('No branch is checked out; choose one to compare.', { branches });
  const base = want.base ?? await detectBase(config, run);
  if (!base) return empty('No main branch was found; choose the branch to compare against.', { branch, branches });
  const head = { branch, base, branches };
  for (const name of [branch, base]) if (!await exists(run, name)) return empty(`No branch named ${name} in this project.`, head);
  if (branch === base) return empty(`${branch} is the main branch; there is nothing to compare it with.`, head);

  const range = `${base}...${branch}`;
  const [numstat, patch] = await Promise.all([run([...DIFF, '--numstat', '-z', range, '--']), run([...DIFF, range, '--'], config.evidenceChangesChars)]);
  if (!numstat.ok || !patch.ok) return empty('The changes could not be read from git.', head);

  const chunks = patch.stdout.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
  const files: ChangedFile[] = [];
  let hidden = false;
  let more = patch.truncated;
  numstat.stdout.split('\0').filter(Boolean).forEach((line, i) => {
    const [added, removed, ...rest] = line.split('\t');
    const path = rest.join('\t');
    if (isSensitiveOnDisk(root, path)) { hidden = true; return; }
    if (files.length >= config.evidenceChangesFiles) { more = true; return; }
    const binary = added === '-';
    const chunk = binary ? undefined : chunks[i];
    const cut = !binary && (chunk === undefined || chunk.length > config.evidenceChangesFileChars || (i === chunks.length - 1 && patch.truncated));
    files.push({ path, added: binary ? null : Number(added), removed: binary ? null : Number(removed), binary, diff: chunk ? redactSecrets(chunk.slice(0, config.evidenceChangesFileChars)).text : null, truncated: cut });
  });
  return { ...head, files, hidden, truncated: more, note: files.length || hidden ? null : `${branch} holds no change against ${base}.` };
}
