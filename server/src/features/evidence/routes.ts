import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { isActiveSession, type Artifact, type EvidenceFile, type EvidenceResponse, type SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { caseInsensitiveFs } from '../../shared/paths.ts';
import { verificationStatus, type ReportSource } from '../harness/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { afterChange } from './after-change.ts';
import { checkedAfterEdit } from './checked.ts';
import { approvalCheck, type ApprovalStore } from './approval.ts';
import { citationsCheck, collectCitations } from './citations.ts';
import { coverageCheck } from './coverage.ts';
import { dataOutputsCheck } from './data-outputs.ts';
import { numbersCheck, traceNumbers } from './numbers.ts';
import { runChecks } from './checks.ts';
import { shellCommands } from './commands.ts';
import { readWorkingDiff, type WorkingDiff } from './diff.ts';

export interface EvidenceRouteDeps {
  config: Config;
  registry: ProjectRegistry;
  approvals: ApprovalStore;
  reports: ReportSource;
  // Supplied by the composition root, so this feature does not reach into sessions or artifacts.
  session: (id: string) => SessionRecord | undefined;
  attributed: (projectId: string, root: string, sessionId: string) => Artifact[];
  // Absolute paths the session's file tools reported writing, including files the artifact listing never shows.
  written: (projectId: string, sessionId: string) => string[];
  // Without git: the session's files against the restore point taken when it started.
  fromRestorePoint?: (projectId: string, sessionId: string, files: string[]) => Promise<WorkingDiff | null>;
}

// The listing skips dot and credential files, so the session's own record decides which files are scanned.
export function sessionFiles(root: string, workedIn: string, artifacts: Artifact[], written: string[]): { path: string; bytes: number }[] {
  const key = (p: string) => (caseInsensitiveFs ? p.toLowerCase() : p);
  const files = new Map(artifacts.map((a) => [key(a.path), { path: a.path, bytes: a.bytes }]));
  for (const absolute of written) {
    const relative = path.relative(workedIn, absolute).split(path.sep).join('/');
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || files.has(key(relative))) continue;
    try {
      const stat = fs.statSync(path.join(root, relative));
      if (stat.isFile()) files.set(key(relative), { path: relative, bytes: stat.size });
    } catch { /* removed since */ }
  }
  return [...files.values()];
}

// One session's evidence, read once it has finished; the same answer the route and the board's gate use.
export function evidenceReader({ config, registry, approvals, reports, session, attributed, written, fromRestorePoint }: EvidenceRouteDeps): (sessionId: string) => Promise<EvidenceResponse> {
  return async (sid) => {
    const record = session(sid);
    if (!record) throw new HttpError('No such session.', 404);
    if (isActiveSession(record.status)) throw new HttpError('This session is still running; evidence is read once it has finished.', 409);
    const project = registry.require(record.projectId);

    // An isolated session worked in its own copy; once that copy is removed nothing of it is left to read.
    const root = fs.existsSync(record.root) ? record.root : project.path;
    const artifacts = sessionFiles(root, record.root, attributed(project.id, root, record.id), written(project.id, record.id));
    const paths = artifacts.map((a) => a.path);
    const fromGit = await readWorkingDiff(config, root, paths);
    const fromPoint = fromGit || root !== project.path ? null : await fromRestorePoint?.(project.id, record.id, paths) ?? null;
    const diff = fromGit ?? fromPoint;
    const files: EvidenceFile[] = artifacts.map((a) => {
      const stat = diff?.stats.get(a.path);
      const binary = diff?.binary.has(a.path) ?? false;
      const state = !diff ? 'unknown' : diff.untracked.has(a.path) ? 'untracked' : stat || binary ? 'modified' : 'unchanged';
      return { path: a.path, bytes: a.bytes, state, added: diff && !binary ? stat?.added ?? 0 : null, removed: diff && !binary ? stat?.removed ?? 0 : null };
    });
    const all = shellCommands(record.events);
    const commands = all.slice(-config.evidenceCommandLimit);
    const report = reports.report(project.id).report;
    const docs = files.filter((f) => f.state !== 'unchanged' && config.evidenceDocExtensions.includes(path.extname(f.path).toLowerCase())).map((f) => f.path);
    const found = collectCitations(root, docs, config.evidenceDocReadBytes);
    const cited = citationsCheck(root, docs, { readBytes: config.evidenceDocReadBytes, shown: config.evidenceShown }, found);
    const tally = traceNumbers(root, docs, { readBytes: config.evidenceDocReadBytes, textExtensions: [...config.evidenceDocExtensions, ...config.evidenceDataExtensions] });
    const numbers = numbersCheck(tally, config.evidenceShown);
    const data = dataOutputsCheck(paths, all, { extensions: config.evidenceDataExtensions, general: project.kind === 'general', shown: config.evidenceShown });
    const approving = project.kind === 'general' && docs.length > 0 && !found.local && !tally.found && !tally.missing.length;
    const approval = approving ? { at: approvals.get(record.id) } : null;
    const approvalLine = approval ? approvalCheck(approval, record.updatedAt, config.evidenceApprovalDays, new Date()) : null;
    const coverage = coverageCheck({ citations: found, numbers: tally, dataOutputs: data.outputs, approvalPending: approval !== null && !approval.at });
    const checked = project.kind === 'software' ? checkedAfterEdit(record.events, { extra: config.evidenceCheckCommands, verification: report?.verification ?? null, root }) : null;

    return {
      sessionId: record.id, repository: fromGit !== null, diffSource: fromGit ? 'git' : fromPoint ? 'restore-point' : null, files,
      totals: { added: files.reduce((n, f) => n + (f.added ?? 0), 0), removed: files.reduce((n, f) => n + (f.removed ?? 0), 0) },
      commands, commandsOmitted: all.length - commands.length,
      checks: [...runChecks({ files, commands: all, diff, watchPatterns: config.evidenceWatchPatterns, diffLimitLines: config.evidenceDiffLimitLines, shown: config.evidenceShown }), ...(checked ? [checked] : []), ...[cited, numbers, data.check, approvalLine, coverage].filter((x) => x !== null)],
      harness: report ? { status: verificationStatus(report.verification), run: report.verification } : null,
      approval,
      afterChange: project.kind === 'software' ? afterChange(record.events, { extra: config.evidenceCheckCommands, root, complete: record.droppedEvents === 0 }) : null,
    } satisfies EvidenceResponse;
  };
}

export function evidenceRoutes(deps: EvidenceRouteDeps): Hono {
  const { session, approvals } = deps;
  const read = evidenceReader(deps);
  const app = new Hono();

  app.get('/api/sessions/:sid/evidence', async (c) => c.json(await read(c.req.param('sid'))));

  app.post('/api/sessions/:sid/evidence/approval', async (c) => {
    const record = session(c.req.param('sid'));
    if (!record) throw new HttpError('No such session.', 404);
    if (isActiveSession(record.status)) throw new HttpError('This session is still running; approve its output once it has finished.', 409);
    const body = await c.req.json().catch(() => ({})) as { approved?: unknown };
    if (typeof body.approved !== 'boolean') throw new HttpError('Send {"approved": true} or {"approved": false}.', 400);
    approvals.set(record.id, body.approved, new Date());
    return c.json({ approved: body.approved });
  });

  return app;
}
