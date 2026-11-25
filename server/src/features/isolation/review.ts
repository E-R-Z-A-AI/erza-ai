import type { IsolatedWorktree, IsolationFile, IsolationReview } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { readText, resolveInside } from '../../shared/paths.ts';
import { ok, said, type Git } from './git.ts';

const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];

// Everything the copy holds that its base lacks: commits on its branch, uncommitted edits and new untracked files.
export async function readReview(git: Git, config: Config, w: IsolatedWorktree): Promise<Omit<IsolationReview, 'target'>> {
  const [numstat, patch, others, status] = await Promise.all([
    git(w.path, [...DIFF, '--numstat', '-z', w.base]),
    git(w.path, [...DIFF, w.base], config.isolationDiffChars),
    git(w.path, ['ls-files', '--others', '--exclude-standard', '-z']),
    git(w.path, ['status', '--porcelain']),
  ]);
  const failed = [numstat, patch, others, status].find((r) => !ok(r));
  if (failed) throw new HttpError(`The changes in the copy could not be read: ${said(failed)}`, 500);

  // numstat and the patch list files in the same order, so the nth chunk belongs to the nth file.
  const chunks = patch.stdout.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
  let budget = config.isolationDiffChars - patch.stdout.length;
  const files: IsolationFile[] = numstat.stdout.split('\0').filter(Boolean).map((line, i) => {
    const [added, removed, ...rest] = line.split('\t');
    const binary = added === '-';
    const chunk = binary ? undefined : chunks[i];
    const cut = !binary && (chunk === undefined || (i === chunks.length - 1 && patch.truncated) || chunk.length > config.isolationFileDiffChars);
    return { path: rest.join('\t'), added: binary ? null : Number(added), removed: binary ? null : Number(removed), untracked: false, diff: chunk ? chunk.slice(0, config.isolationFileDiffChars) : null, truncated: cut };
  });

  for (const rel of others.stdout.split('\0').filter(Boolean)) {
    let body: string | null = null;
    if (budget > 0) {
      try { body = readText(w.path, resolveInside(w.path, rel), Math.min(budget, config.isolationFileDiffChars) + 1); } catch { /* outside the copy or unreadable */ }
    }
    if (body === null || body.includes('\0')) { files.push({ path: rel, added: null, removed: 0, untracked: true, diff: null, truncated: budget <= 0 }); continue; }
    const cut = body.length > Math.min(budget, config.isolationFileDiffChars);
    const lines = (cut ? body.slice(0, -1) : body).split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    const diff = [`--- /dev/null`, `+++ b/${rel}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n');
    budget -= diff.length;
    files.push({ path: rel, added: cut ? null : lines.length, removed: 0, untracked: true, diff, truncated: cut });
  }

  return { files, uncommitted: status.stdout.split(/\r?\n/).filter(Boolean).length, truncated: patch.truncated || budget <= 0 };
}
