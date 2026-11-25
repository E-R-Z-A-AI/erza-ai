import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { HarnessDecision, HarnessStream, StreamCloseResponse, StreamStates, TaskDetail } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { detectHarness, runWorkflowArgs } from '../harness/index.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import { closedStreams, commitsSince } from './git.ts';
import { streamLook, type OwnerEvent } from './signals.ts';

export interface StreamsDeps {
  config: Config;
  registry: ProjectRegistry;
  audit: Audit;
  records: (p: ProjectRecord) => { streams: HarnessStream[]; decisions: HarnessDecision[]; tasks: TaskDetail[] };
  sessionEnded: (projectId: string, agent: string) => boolean | null;
  ownerEvents: (projectId: string) => Promise<OwnerEvent[]>;
}

const STREAM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const isDone = (t: TaskDetail) => ['done', 'accepted'].includes((t.fields.state ?? '').toLowerCase()) || t.folder.split('/').includes('done');

function decisionEvents(decisions: HarnessDecision[]): OwnerEvent[] {
  return decisions.filter((d) => d.facts.Decided).map((d) => ({ kind: 'decision' as const, at: d.facts.Decided, text: `${d.title} ${d.path} ${Object.values(d.facts).join(' ')}`, label: `Decision recorded: ${d.title}` }));
}

export function streamRoutes(deps: StreamsDeps): Hono {
  const { config, registry, audit } = deps;
  const app = new Hono();
  const git = { git: config.git, timeoutMs: config.projectGitTimeoutMs, outputLimitChars: config.outputLimitChars };

  app.get('/api/projects/:id/harness/streams', async (c) => {
    const p = registry.require(c.req.param('id'));
    const { streams, decisions, tasks } = deps.records(p);
    const taskStates = tasks.map((t) => ({ key: t.key, done: isDone(t) }));
    const owner = streams.some((s) => s.fields.status === 'waiting-owner') ? [...decisionEvents(decisions), ...await deps.ownerEvents(p.id)] : [];
    const looks = await Promise.all(streams.map(async (s) => streamLook(
      { id: s.id, status: s.fields.status ?? '', agent: s.fields.agent ?? '', next: s.fields.next ?? '', body: s.body, updated: s.fields.updated ?? '' },
      { tasks: taskStates, commits: await commitsSince(p.path, s.paths, s.fields.updated ?? '', config.handoffCommitsMax, git), agentEnded: s.fields.agent ? deps.sessionEnded(p.id, s.fields.agent) : null, ownerEvents: owner },
    )));
    const closed = await closedStreams(p.path, new Set(streams.map((s) => s.id)), config.handoffClosedDays, config.handoffClosedMax, git);
    return c.json({ looks, closed, closedDays: config.handoffClosedDays } satisfies StreamStates);
  });

  app.post('/api/projects/:id/harness/streams/:sid/close', async (c) => {
    const p = registry.require(c.req.param('id'));
    const sid = c.req.param('sid');
    if (!STREAM_ID.test(sid)) throw new HttpError('That is not a stream name.', 400);
    if (detectHarness(p.path).layout === 'none') throw new HttpError('This folder has no Agent Harness Kit installed.', 409);
    if (!fs.existsSync(path.join(p.path, '.agents', 'handoff', `${sid}.md`))) throw new HttpError('No such open stream.', 404);
    const b = await readBody(c);
    if (b.confirm !== true) throw new HttpError(`Closing ${sid} deletes .agents/handoff/${sid}.md; git keeps its history. Confirm it explicitly.`, 428);
    const note = { actor: 'person' as const, area: 'harness' as const, action: 'handoff stream closed', projectId: p.id, detail: sid };
    const r = await runWorkflowArgs(config, p.path, ['handoff', 'close', sid], config.diagnosticTimeoutMs, c.req.raw.signal);
    const removed = r.outcome === 'exited' && r.exitCode === 0 && !fs.existsSync(path.join(p.path, '.agents', 'handoff', `${sid}.md`));
    audit({ ...note, outcome: removed ? 'removed' : 'failed' });
    if (!removed) throw new HttpError(`The kit could not close ${sid}: ${(r.stderr || r.stdout).trim().slice(0, 300) || 'no output'}`, 502);
    return c.json({ id: sid, removed, committed: false, message: `Closed ${sid}. The deletion is not committed yet; commit it to keep it in history.` } satisfies StreamCloseResponse);
  });

  return app;
}
