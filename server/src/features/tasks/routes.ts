import { Hono, type Context } from 'hono';
import type { TaskEdit, TaskEditResult, TaskRow, TasksResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { Audit } from '../../shared/audit.ts';
import type { ReportSource } from '../harness/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { readTaskDetails } from './contracts.ts';
import { assertEditable, cleanText, editTask, mirrorInstructions, newProtectedWrites, validWrites } from './edit.ts';
import type { TaskInstructions } from './instructions.ts';

export type TaskCheck = (projectId: string, root: string) => Promise<{ status: string; message: string } | null>;

const EDIT_KEYS = ['title', 'goal', 'outOfScope', 'accept', 'writes'] as const;

export function taskRoutes({ config, registry, reports, check, instructions, audit = () => {} }: { config: Config; registry: ProjectRegistry; reports: ReportSource; check: TaskCheck; instructions: TaskInstructions; audit?: Audit }): Hono {
  const app = new Hono();
  app.get('/api/projects/:id/tasks', (c) => {
    const p = registry.require(c.req.param('id'));
    const cached = reports.report(p.id);
    const details = readTaskDetails(p.path, config.fileLimitChars, config.boardKitReasonChars).map((d) => ({ ...d, instructions: instructions.get(p.id, d.key) }));
    const byKey = new Map(details.map((d) => [d.key, d]));
    const reported = new Set((cached.report?.tasks ?? []).map((t) => t.id));
    const fromReport: TaskRow[] = (cached.report?.tasks ?? []).map((t) => ({ ...t, detail: byKey.get(t.id) ?? null }));
    // A contract the report does not name yet still shows, with evidence unknown rather than guessed.
    const onlyOnDisk: TaskRow[] = details.filter((d) => !reported.has(d.key)).map((d) => ({
      id: d.key, title: d.fields.title ?? '', state: d.fields.state ?? 'unknown', owner: d.fields.owner ?? '',
      evidence: { status: 'unknown', when: null, recorded: null, current: null }, tokens: null, budget: null, claim: null, detail: d,
    }));
    return c.json({ tasks: [...fromReport, ...onlyOnDisk], reportAt: cached.at } satisfies TasksResponse);
  });

  const ref = (c: Context) => `${c.req.param('scope')}/${c.req.param('task')}`;

  const change = async (c: Context, what: string, run: (root: string, projectId: string, body: Record<string, unknown>) => string) => {
    const p = registry.require(c.req.param('id'));
    const body = await readBody(c);
    let detail: string;
    try { detail = run(p.path, p.id, body); }
    catch (e) {
      audit({ actor: 'person', area: 'harness', action: `${what} refused`, projectId: p.id, detail: `${ref(c)}: ${(e as Error).message}`.slice(0, config.listOutputChars), outcome: e instanceof HttpError ? String(e.status) : 'error' });
      throw e;
    }
    audit({ actor: 'person', area: 'harness', action: what, projectId: p.id, detail: `${ref(c)}${detail}`.slice(0, config.listOutputChars), outcome: 'written' });
    return c.json({ ref: ref(c), check: await check(p.id, p.path).catch(() => null) } satisfies TaskEditResult);
  };

  app.patch('/api/projects/:id/tasks/:scope/:task', (c) => change(c, 'task edited', (root, _id, body) => {
    const patch: TaskEdit = {};
    for (const k of EDIT_KEYS) if (k in body) (patch as Record<string, unknown>)[k] = body[k];
    if (Object.keys(patch).length === 0) throw new HttpError(`Send at least one of ${EDIT_KEYS.join(', ')}.`);
    const done = editTask(root, ref(c), patch, config, { confirmProtected: body.confirmProtected === true, limitChars: config.fileLimitChars });
    const w = done.writes ? `; writes ${JSON.stringify(done.writes.old)} -> ${JSON.stringify(done.writes.next)}` : '';
    const p = done.protectedPaths.length ? `; confirmed protected ${JSON.stringify(done.protectedPaths)}` : '';
    return `: ${done.fields.join(', ')}${w}${p}`;
  }));

  app.post('/api/projects/:id/tasks/:scope/:task/writes-check', async (c) => {
    const p = registry.require(c.req.param('id'));
    const writes = validWrites((await readBody(c)).writes, config);
    return c.json({ protectedPaths: newProtectedWrites(p.path, ref(c), writes, config, config.fileLimitChars) });
  });

  app.put('/api/projects/:id/tasks/:scope/:task/instructions', (c) => change(c, 'task instructions written', (root, projectId, body) => {
    const text = cleanText(body.instructions, 'The instructions', config.taskTextChars);
    assertEditable(root, ref(c));
    instructions.set(projectId, ref(c), text);
    const mirrored = mirrorInstructions(root, ref(c), text);
    return `: ${text.length} characters${mirrored ? '' : '; the PROMPT.md copy was not written'}`;
  }));
  return app;
}
