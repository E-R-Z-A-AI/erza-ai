import path from 'node:path';
import type { BoardCard, KitTaskView } from '../../../../contracts/board.ts';
import type { Config } from '../../shared/config.ts';
import { splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { isCardBranch } from '../board/index.ts';
import type { Git } from '../isolation/index.ts';
import { parseScopeRequest, type ParsedRequest } from './parse.ts';

export interface Found extends ParsedRequest { branch: string | null }

export interface ReportSources { git: Git; root: string; sessionBranches: (sessionIds: string[]) => string[] }

const limits = (config: Config) => ({ paths: config.scopePathsMax, reasonChars: config.scopeReasonChars });

// The agent writes its request on its own card branch, so the project's folder is read first and then the branches the card used, newest first.
export async function findScopeRequest(config: Config, s: ReportSources, card: BoardCard, task: KitTaskView): Promise<Found | null> {
  if (task.state === 'blocked' && task.report) {
    const text = readText(s.root, path.join(s.root, task.report), config.fileLimitChars);
    const parsed = text === null ? null : parseScopeRequest(text, limits(config));
    if (parsed) return { ...parsed, branch: null };
  }
  const folder = path.posix.dirname(task.contract);
  const named = [card.links.branch, ...s.sessionBranches(card.sessionIds)].filter((b): b is string => isCardBranch(config, b));
  const scanned = named.length ? [] : await recentCardBranches(config, s);
  for (const branch of [...new Set([...named, ...scanned])]) {
    const show = async (file: string) => { const r = await s.git(s.root, ['show', `refs/heads/${branch}:${folder}/${file}`], config.fileLimitChars); return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout : null; };
    const contract = await show('CONTRACT.md');
    if (contract === null || splitFrontmatter(contract).fields.state !== 'blocked') continue;
    const report = await show('REPORT.md');
    const parsed = report === null ? null : parseScopeRequest(report, limits(config));
    if (parsed) return { ...parsed, branch };
  }
  return null;
}

async function recentCardBranches(config: Config, s: ReportSources): Promise<string[]> {
  const r = await s.git(s.root, ['for-each-ref', '--sort=-committerdate', `--count=${config.scopeBranchScan}`, '--format=%(refname:short)', `refs/heads/${config.boardBranchPrefix}/`]);
  return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout.split(/\r?\n/).filter((b) => isCardBranch(config, b)) : [];
}
