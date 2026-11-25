import type { PullChecks, PullResponse, PullState, PullView } from '../../../../contracts/changes.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';

const FIELDS = 'number,title,state,url,isDraft,statusCheckRollup';
const GOOD = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const WAITING = new Set(['PENDING', 'EXPECTED']);

interface Check { status?: string; conclusion?: string; state?: string }

export function summariseChecks(rollup: unknown): PullChecks {
  const sum: PullChecks = { passed: 0, failed: 0, pending: 0 };
  for (const c of (Array.isArray(rollup) ? rollup : []) as Check[]) {
    const state = c.state ?? (c.status === 'COMPLETED' ? c.conclusion : 'PENDING');
    if (state && GOOD.has(state)) sum.passed++;
    else if (!state || WAITING.has(state)) sum.pending++;
    else sum.failed++;
  }
  return sum;
}

function stateOf(raw: string, draft: boolean): PullState {
  if (raw === 'MERGED') return 'merged';
  if (raw === 'CLOSED') return 'closed';
  return draft ? 'draft' : 'open';
}

export function parsePulls(json: string): PullView | null {
  let rows: unknown;
  try { rows = JSON.parse(json); } catch { return null; }
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || typeof row !== 'object' || typeof row.number !== 'number' || typeof row.url !== 'string') return null;
  return { number: row.number, title: String(row.title ?? ''), state: stateOf(String(row.state), row.isDraft === true), url: row.url, checks: summariseChecks(row.statusCheckRollup) };
}

const SIGNED_OUT = /auth login|not logged in|authentication|GH_TOKEN|HTTP 401/i;

export function ghProblem(r: { outcome: string; stderr: string }): string {
  if (r.outcome === 'not-found') return 'The GitHub CLI (gh) is not installed, so pull requests are not shown.';
  if (r.outcome === 'timeout') return 'GitHub did not answer in time; pull requests are not shown.';
  if (SIGNED_OUT.test(r.stderr)) return 'Sign in with gh auth login to see pull requests.';
  return 'Pull requests could not be read for this project.';
}

export class PullReader {
  private readonly cache = new Map<string, { at: number; value: PullResponse }>();
  private readonly config: Config;
  constructor(config: Config) { this.config = config; }

  async find(root: string, branch: string): Promise<PullResponse> {
    const key = `${root}\0${branch}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.config.evidencePrCacheMs) return hit.value;
    const value = await this.read(root, branch);
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async read(root: string, branch: string): Promise<PullResponse> {
    const r = await runProcess(this.config.gh, ['pr', 'list', `--head=${branch}`, '--state', 'all', '--limit', '1', '--json', FIELDS], {
      cwd: root, timeoutMs: this.config.evidencePrTimeoutMs, outputLimitChars: this.config.evidencePrOutputChars,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    });
    if (r.outcome !== 'exited' || r.exitCode !== 0) return { status: 'unavailable', branch, note: ghProblem(r) };
    const pull = parsePulls(r.stdout);
    return pull ? { status: 'found', branch, pull } : { status: 'none', branch };
  }
}
