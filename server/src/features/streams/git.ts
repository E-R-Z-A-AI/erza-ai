import { runProcess } from '../../shared/process.ts';
import type { ClosedStream, StreamCommit } from '../../../../contracts/api.ts';

export interface StreamGit { git: string; timeoutMs: number; outputLimitChars: number }

const FIELD = '\x1f';
const RECORD = '\x1e';
const HANDOFF_FILE = /^\.agents\/handoff\/([^/]+)\.md$/i;
const NOT_STREAMS = /^(README|_TEMPLATE)$/i;

async function git(root: string, g: StreamGit, args: string[]): Promise<string> {
  const r = await runProcess(g.git, ['-C', root, '-c', 'core.fsmonitor=false', ...args], { cwd: root, timeoutMs: g.timeoutMs, outputLimitChars: g.outputLimitChars });
  return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout : '';
}

export async function commitsSince(root: string, paths: string[], updated: string, max: number, g: StreamGit): Promise<StreamCommit[]> {
  const since = Date.parse(updated);
  if (!paths.length || !Number.isFinite(since)) return [];
  const out = await git(root, g, ['log', `--since=${new Date(since).toISOString()}`, '-n', String(max), `--format=%H${FIELD}%cI${FIELD}%s`, '--', ...paths.map((p) => `:(glob)${p}`)]);
  return out.split('\n').filter(Boolean).map((l) => { const [sha, at, subject] = l.split(FIELD); return { sha, at, subject }; });
}

export async function closedStreams(root: string, open: Set<string>, days: number, max: number, g: StreamGit, now = Date.now()): Promise<ClosedStream[]> {
  const since = new Date(now - days * 86_400_000).toISOString();
  const out = await git(root, g, ['log', `--since=${since}`, '--diff-filter=D', '--name-only', `--format=${RECORD}%H${FIELD}%cI${FIELD}%s`, '--', '.agents/handoff']);
  const closed = new Map<string, ClosedStream>();
  for (const chunk of out.split(RECORD).filter(Boolean)) {
    const [head, ...files] = chunk.split('\n');
    const [sha, at, subject] = head.split(FIELD);
    for (const f of files) {
      const id = HANDOFF_FILE.exec(f.trim())?.[1];
      if (id && !NOT_STREAMS.test(id) && !open.has(id) && !closed.has(id)) closed.set(id, { id, subject, at, sha, uncommitted: false });
    }
  }
  const status = await git(root, g, ['status', '--porcelain', '--', '.agents/handoff']);
  for (const l of status.split('\n')) {
    if (!/^( D|D |AD)/.test(l)) continue;
    const id = HANDOFF_FILE.exec(l.slice(3).trim())?.[1];
    if (id && !NOT_STREAMS.test(id) && !open.has(id)) closed.set(id, { id, subject: 'Deleted; git has not recorded it yet', at: new Date(now).toISOString(), sha: null, uncommitted: true });
  }
  return [...closed.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}
