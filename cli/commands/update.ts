import type { UpdateKind, UpdateProgress, UpdateStep, VersionStatus } from '../../contracts/api.ts';
import { lastOutcome } from '../../server/src/features/lifecycle/local.ts';
import { CliError, EXIT, type Api } from '../api.ts';
import { appRefusal, ownership } from '../app-guard.ts';
import type { Command } from '../context.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const WORD: Record<UpdateStep['state'], string> = { waiting: 'waiting', running: 'now', done: 'done', failed: 'FAILED' };

export function versionLines(v: VersionStatus): string[] {
  if (v.state === 'same') return [`  ${v.summary}${v.running.commit ? ` (commit ${v.running.commit.slice(0, 7)})` : ''}`];
  return [
    `  ${v.summary}. Take it up with: npm run erza -- update`,
    ...v.changes.map((c) => `    - ${c.text}`),
    ...v.commits.shown.map((c) => `      ${c.hash} ${c.subject}`),
    ...(v.commits.count > v.commits.shown.length ? [`      and ${v.commits.count - v.commits.shown.length} more`] : []),
  ];
}

async function newBridge(api: Api, before: string, until: number): Promise<VersionStatus | null> {
  while (Date.now() < until) {
    await sleep(api.pollMs / 4);
    const v = await api.get<VersionStatus>('/api/lifecycle/version').catch(() => null);
    if (v && v.running.startedAt !== before) return v;
  }
  return null;
}

const follow = (kind: UpdateKind): Command => async ({ api, opts, emit }) => {
  const before = await api.get<VersionStatus>('/api/lifecycle/version?fresh=1');
  const refusal = appRefusal(kind, ownership(before, api.config.dataDir));
  if (refusal) throw new CliError(refusal);
  let p = await api.post<UpdateProgress>(`/api/lifecycle/${kind}`, { force: opts.force === true });
  if (p.outcome === 'nothing') { emit(p, 'ERZA already runs the code in its folder; there is nothing to update.'); return EXIT.ok; }
  if (!opts.json) console.log(kind === 'update' ? `Updating ERZA: ${before.summary}` : 'Restarting ERZA.');
  const said = new Map<string, string>();
  const show = () => {
    for (const s of p.steps) {
      if (s.state === 'waiting' || said.get(s.id) === s.state) continue;
      said.set(s.id, s.state);
      if (!opts.json) console.log(`  [${WORD[s.state]}] ${s.label}${s.detail && s.state !== 'failed' ? `: ${s.detail}` : ''}`);
    }
  };
  show();
  while (p.outcome === 'running') {
    await sleep(api.pollMs / 4);
    // The bridge may already be stopping when the last step is done.
    p = await api.get<UpdateProgress>('/api/lifecycle/update').catch((): UpdateProgress => ({ ...p, outcome: 'restarting' }));
    show();
  }
  if (p.outcome === 'failed') throw new CliError(`${p.error}\nThe running ERZA was left as it is. Steps are in ${p.logFile}.`);
  const after = await newBridge(api, before.running.startedAt, Date.now() + p.restartTimeoutMs + api.config.shutdownGraceMs * 3);
  if (!after) {
    const last = lastOutcome(p.logFile);
    throw new CliError(`ERZA did not answer again in time. ${last && !last.ok ? last.detail : `See ${p.logFile}; to start it by hand, run npm start in the ERZA folder.`}`, EXIT.notRunning);
  }
  const commit = after.running.commit ? `${after.running.commit.slice(0, 7)}${after.running.subject ? ` (${after.running.subject})` : ''}` : 'the code in its folder';
  if (after.desktopApp) {
    emit({ progress: p, version: after }, `ERZA was restarted inside the installed app at http://127.0.0.1:${api.config.port}; it stays in the app.`);
    return EXIT.ok;
  }
  emit({ progress: p, version: after }, [
    `ERZA was ${kind === 'update' ? 'updated' : 'restarted'}: it runs ${commit} at http://127.0.0.1:${api.config.port}.`,
    `It now runs in the background, not in a terminal; its output goes to ${p.outputFile}. Stop it with npm run erza -- stop.`,
  ].join('\n'));
  return EXIT.ok;
};

export const update = follow('update');
export const restart = follow('restart');
