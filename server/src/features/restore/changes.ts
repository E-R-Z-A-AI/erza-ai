import type { RestoreChange } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { parseDiff, type WorkingDiff } from '../evidence/index.ts';
import { ok, said, type StoreGit } from './git.ts';

export type FileChange = Omit<RestoreChange, 'by' | 'note'>;

const DIFF = ['diff', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv'];
const KIND: Record<string, FileChange['kind']> = { A: 'added', D: 'deleted' };

export async function changedPaths(git: StoreGit, from: string, to: string): Promise<{ path: string; kind: FileChange['kind'] }[]> {
  const listed = await git([...DIFF, '--name-status', '-z', from, to]);
  if (!ok(listed)) throw new HttpError(`The restore point could not be compared: ${said(listed)}`, 500);
  if (listed.truncated) throw new HttpError('The restore point could not be compared: too many files changed to list (over ACC_RESTORE_GIT_OUTPUT_CHARS).', 409);
  const parts = listed.stdout.split('\0');
  const out: { path: string; kind: FileChange['kind'] }[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ kind: KIND[parts[i]] ?? 'changed', path: parts[i + 1] });
  return out;
}

// numstat and the patch list files in the same order, so the nth chunk belongs to the nth file.
export async function fileChanges(git: StoreGit, config: Config, from: string, to: string): Promise<{ changes: FileChange[]; truncated: boolean }> {
  const [paths, numstat, patch] = await Promise.all([
    changedPaths(git, from, to),
    git([...DIFF, '--numstat', '-z', from, to]),
    git([...DIFF, from, to], { outputLimitChars: config.restoreDiffChars }),
  ]);
  if (!ok(numstat) || !ok(patch)) throw new HttpError(`The restore point could not be compared: ${said(ok(numstat) ? patch : numstat)}`, 500);
  const counts = numstat.stdout.split('\0').filter(Boolean).map((l) => l.split('\t'));
  const chunks = patch.stdout.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
  const changes = paths.map(({ path, kind }, i): FileChange => {
    const [added, removed] = counts[i] ?? ['-', '-'];
    const binary = added === '-';
    const chunk = binary ? undefined : chunks[i];
    const cut = !binary && (chunk === undefined || (i === chunks.length - 1 && patch.truncated) || chunk.length > config.restoreFileDiffChars);
    return { path, kind, added: binary ? null : Number(added), removed: binary ? null : Number(removed), diff: chunk ? chunk.slice(0, config.restoreFileDiffChars) : null, truncated: cut };
  });
  return { changes, truncated: patch.truncated };
}

export interface OneFileChange { kind: FileChange['kind'] | null; diff: string | null; truncated: boolean; binary: boolean }

// One file between a point and now: null kind when it is the same in both.
export async function oneFileChange(git: StoreGit, config: Config, from: string, to: string, file: string, context: number): Promise<OneFileChange> {
  const out = await git([...DIFF, `-U${context}`, from, to, '--', file], { outputLimitChars: config.restoreFileDiffChars });
  if (!ok(out)) throw new HttpError(`The restore point could not be compared: ${said(out)}`, 500);
  if (!out.stdout.trim()) return { kind: null, diff: null, truncated: false, binary: false };
  const kind = /^new file mode/m.test(out.stdout) ? 'added' : /^deleted file mode/m.test(out.stdout) ? 'deleted' : 'changed';
  const binary = /^Binary files .* differ$/m.test(out.stdout);
  return { kind, diff: binary ? null : out.stdout, truncated: out.truncated, binary };
}

// The evidence feature's view of the same comparison, limited to the session's files.
export async function workingDiff(git: StoreGit, config: Config, from: string, to: string, files: string[]): Promise<WorkingDiff | null> {
  if (!files.length) return parseDiff('', false, new Set());
  const [diff, paths] = await Promise.all([git([...DIFF, '-U0', from, to, '--', ...files], { outputLimitChars: config.evidenceGitOutputChars }), changedPaths(git, from, to)]);
  if (!ok(diff)) return null;
  const wanted = new Set(files);
  return parseDiff(diff.stdout, diff.truncated, new Set(paths.filter((p) => p.kind === 'added' && wanted.has(p.path)).map((p) => p.path)));
}
