import { Hono } from 'hono';
import type { KitDocDraft, KitNumbersResponse, KitProposal, WeeklyReportsResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { decideProposal } from './commands.ts';
import type { DocDrafts } from './drafts.ts';
import { approver } from './jobs.ts';
import type { KitNumbersService } from './numbers.ts';
import { waitingProposals } from './proposals.ts';
import type { WeeklyReports } from './weekly.ts';

export interface KitNumbersRouteDeps { config: Config; registry: ProjectRegistry; numbers: KitNumbersService; drafts: DocDrafts; weekly: WeeklyReports; audit: Audit }

export function kitNumbersRoutes({ config, registry, numbers, drafts, weekly, audit }: KitNumbersRouteDeps): Hono {
  const app = new Hono();
  const note = (projectId: string, action: string, outcome: string, detail: string) => audit({ actor: 'person', area: 'harness', action, outcome, projectId, detail });

  app.get('/api/kit-numbers', async (c) => c.json(await numbers.all(c.req.query('fresh') === '1', c.req.query('projectId') || undefined) satisfies KitNumbersResponse));

  app.get('/api/kit-proposals', (c) => c.json({ proposals: registry.list().flatMap((p) => waitingProposals(p.id, p.path, config.fileLimitChars)) satisfies KitProposal[] }));

  for (const decision of ['accept', 'reject'] as const) {
    app.post(`/api/projects/:id/kit-proposals/${decision}`, async (c) => {
      const project = registry.require(c.req.param('id'));
      const { file } = await readBody(c);
      if (typeof file !== 'string') throw new HttpError('Name the proposal file.');
      try { await decideProposal(config, project.path, file, decision); } catch (error) { throw new HttpError((error as Error).message, 409); }
      const by = await approver(config, project.path);
      note(project.id, `kit proposal ${decision}ed`, `${decision}ed`, `${file} by ${by}`);
      return c.json({ ok: true, by });
    });
  }

  app.get('/api/kit-drafts', (c) => c.json({ drafts: drafts.list() satisfies KitDocDraft[] }));

  // The doc is written only here, on the person's approval; the drift report closes once its last draft is decided.
  app.post('/api/kit-drafts/:id/apply', async (c) => {
    const draft = drafts.get(c.req.param('id'));
    const project = registry.require(draft.projectId);
    const by = await approver(config, project.path);
    const done = drafts.apply(draft.id, project.path, by);
    note(project.id, 'doc change approved', done.state, `${done.doc} by ${by}${done.problem ? `: ${done.problem}` : ''}`);
    await closeReport(done, project.path);
    return c.json({ draft: done });
  });

  app.post('/api/kit-drafts/:id/reject', async (c) => {
    const draft = drafts.get(c.req.param('id'));
    const project = registry.require(draft.projectId);
    const by = await approver(config, project.path);
    const done = drafts.reject(draft.id, by);
    note(project.id, 'doc change rejected', 'rejected', `${done.doc} by ${by}`);
    await closeReport(done, project.path);
    return c.json({ draft: done });
  });

  const closeReport = async (d: KitDocDraft, root: string) => {
    if (!d.proposalFile || !drafts.settled(d.projectId, d.proposalFile)) return;
    const anyApplied = drafts.list().some((x) => x.projectId === d.projectId && x.proposalFile === d.proposalFile && x.state === 'applied');
    await decideProposal(config, root, d.proposalFile, anyApplied ? 'accept' : 'reject').catch(() => undefined);
  };

  app.get('/api/weekly-reports', (c) => c.json({ reports: weekly.list(c.req.query('projectId') || undefined) } satisfies WeeklyReportsResponse));

  app.post('/api/projects/:id/weekly-report', async (c) => {
    const project = registry.require(c.req.param('id'));
    try { return c.json({ report: await weekly.write(project) }); } catch (error) { throw new HttpError((error as Error).message, 409); }
  });

  return app;
}
