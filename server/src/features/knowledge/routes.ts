import path from 'node:path';
import { Hono } from 'hono';
import type { FileResponse, HarnessWorkspace, KnowledgeEntry, KnowledgeResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { PathError, readText, resolveInside } from '../../shared/paths.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { ReportSource } from '../harness/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { readTaskDetails } from '../tasks/index.ts';
import { readEntry, readHandoffFiles, readIndex, readSkills } from './readers.ts';
import { readWorkspace } from './records.ts';
import { withDrift } from './drift.ts';

const redactEntry = (entry: KnowledgeEntry | null) => (entry === null ? null : { path: entry.path, text: redactSecrets(entry.text).text });

export function knowledgeRoutes({ config, registry, reports }: { config: Config; registry: ProjectRegistry; reports: ReportSource }): Hono {
  const app = new Hono();
  const limit = config.fileLimitChars;

  app.get('/api/projects/:id/knowledge', (c) => {
    const p = registry.require(c.req.param('id'));
    const report = reports.report(p.id).report;
    return c.json({
      entry: redactEntry(readEntry(p.path, limit)), index: readIndex(p.path, limit),
      handoff: report?.handoff ?? readHandoffFiles(p.path, limit, config.harnessRecordLimit),
      skills: readSkills(p.path, limit), unreachable: report?.knowledge.unreachable ?? [],
    } satisfies KnowledgeResponse);
  });

  app.get('/api/projects/:id/harness', async (c) => {
    const p = registry.require(c.req.param('id'));
    const stale = new Map((reports.report(p.id).report?.handoff ?? []).map((h) => [h.id, h.stale]));
    const tasks = readTaskDetails(p.path, limit);
    const workspace = readWorkspace(p.path, tasks, stale, limit, config.harnessRecordLimit);
    return c.json({ ...workspace, specs: await withDrift(p.path, workspace.specs, tasks, { git: config.git, timeoutMs: config.projectGitTimeoutMs }) } satisfies HarnessWorkspace);
  });

  // One knowledge file, read as text. Only Markdown under .agents/ — the folder the harness writes knowledge into.
  app.get('/api/projects/:id/file', (c) => {
    const p = registry.require(c.req.param('id'));
    const rel = c.req.query('path') ?? '';
    if (!/^\.agents\/[^\0]+\.md$/i.test(rel)) throw new PathError('Only Markdown files under .agents/ can be opened here.');
    // Resolved against .agents itself, so '..' cannot climb out of it into the rest of the repository.
    const full = resolveInside(path.join(p.path, '.agents'), rel.slice('.agents/'.length));
    // readText also checks the real location, so a junctioned .agents cannot lead outside the project.
    const text = readText(p.path, full, limit);
    if (text === null) throw new HttpError('No such file inside this project.', 404);
    return c.json({ path: rel, ...redactSecrets(text) } satisfies FileResponse);
  });

  return app;
}
