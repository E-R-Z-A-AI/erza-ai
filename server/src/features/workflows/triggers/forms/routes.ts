import { Hono, type Context } from 'hono';
import { HttpError } from '../../../../shared/http.ts';
import { readCapped } from '../../../../shared/read-capped.ts';
import { localOwner, type Scope } from '../../../access/index.ts';
import type { RunStore } from '../../engine/run-store.ts';
import type { RunService } from '../../engine/service.ts';
import { FormConfig } from '../../nodes/trigger/form/spec.ts';
import { FormPageConfig } from '../../nodes/trigger/form_page/spec.ts';
import type { WorkflowStore } from '../../store.ts';
import { sameSignature as same } from '../../webhook-sign.ts';
import { FORM_CSP, renderForm, renderMessage } from './render.ts';
import { formFields, readSubmission, type FormShape } from './schema.ts';
import { settleForm } from './settle.ts';
import type { FormSigner } from './signer.ts';

export interface FormSettings { maxFields: number; fieldChars: number; textareaChars: number; stepWaitMs: number; pollMs: number; bodyBytes: number; bodyTimeoutMs: number }
export interface FormDeps {
  // Read on every request, so the kill switch closes every form page at once.
  enabled: () => boolean;
  workflows: Pick<WorkflowStore, 'get' | 'version'>;
  runs: Pick<RunService, 'start' | 'resumeEvent'>;
  store: Pick<RunStore, 'get' | 'interruptsOf'>;
  signer: FormSigner;
  secret: (name: string, scope: Scope) => Promise<string | null>;
  // The scope the form's secret is read in and its runs start under.
  scope: Scope;
  publicHosts: readonly string[];
  settings: FormSettings;
  audit?: (detail: string, outcome: 'accepted' | 'refused', action: 'form page' | 'form submission') => void;
}

const NO_FORM = 'No such form.';
interface Page { title: string; submitLabel: string; thanks: string; shape: FormShape; owner: string; nodeId: string }

function html(c: Context, body: string, status: 200 | 400 | 403 | 404 | 413 = 200): Response {
  c.header('Content-Security-Policy', FORM_CSP);
  c.header('X-Frame-Options', 'DENY');
  c.header('Cache-Control', 'no-store');
  return c.html(body, status);
}

// A cross-site post, or an origin that is neither this host nor a listed tunnel, is refused before anything else is read.
function sameSite(c: Context, publicHosts: readonly string[]): boolean {
  if (c.req.header('sec-fetch-site') === 'cross-site') return false;
  const origin = c.req.header('origin');
  if (origin === undefined) return true;
  try {
    const host = new URL(origin).host.toLowerCase();
    return host === (c.req.header('host') ?? '').toLowerCase() || publicHosts.includes(host);
  } catch { return false; }
}

async function entryPage(d: FormDeps, wid: string, token: string | undefined): Promise<Page | null> {
  const found = await d.workflows.get(wid).catch(() => null);
  const versionId = found?.workflow.publishedVersionId;
  if (!found || !versionId || found.workflow.active === false) return null;
  const def = await d.workflows.version(wid, versionId).then((v) => v.definition).catch(() => null);
  const entry = def?.nodes.find((n) => n.id === def.entry);
  const cfg = entry?.type === 'trigger.form' ? FormConfig.safeParse(entry.config ?? {}) : null;
  if (!def || !entry || !cfg?.success) return null;
  if (cfg.data.access === 'token') {
    const secret = await d.secret(cfg.data.secret!, d.scope).catch(() => null);
    if (!secret || !token || !same(token, secret)) return null;
  }
  const shape = formFields(def.inputs, d.settings.maxFields);
  return 'problem' in shape ? null : { title: cfg.data.title, submitLabel: cfg.data.submitLabel, thanks: cfg.data.thanks, shape, owner: `workflow:${wid}`, nodeId: entry.id };
}

async function laterPage(d: FormDeps, rid: string, nid: string, t: string | undefined): Promise<(Page & { interruptId: string }) | null> {
  const run = await d.store.get(rid).catch(() => null);
  if (!run) return null;
  const open = (await d.store.interruptsOf(rid, 'open')).find((i) => i.nodeId === nid && i.interrupt.waits?.kind === 'event');
  if (!open || !(await d.signer.checkCapability(t ?? null, rid, nid, open.id))) return null;
  const node = (await d.workflows.version(run.workflowId, run.versionId)).definition.nodes.find((n) => n.id === nid);
  const cfg = node?.type === 'form.page' ? FormPageConfig.safeParse(node.config ?? {}) : null;
  if (!cfg?.success) return null;
  const shape = formFields({ type: 'object', properties: cfg.data.fields, required: cfg.data.required ?? [] }, d.settings.maxFields);
  return 'problem' in shape ? null : { title: cfg.data.title, submitLabel: cfg.data.submitLabel, thanks: '', shape, owner: `run:${rid}`, nodeId: nid, interruptId: open.id };
}

// The form pages: built from the workflow's inputs, no script, a pinned style, a signed single-use CSRF token, and a signed address for each later page.
export function formRoutes(d: FormDeps): Hono {
  const app = new Hono();
  const s = d.settings;
  const missing = (c: Context, what: string, action: 'form page' | 'form submission') => { d.audit?.(`${what}: refused`, 'refused', action); return html(c, renderMessage('Not found', NO_FORM), 404); };
  const show = async (c: Context, p: Page, action: string, typed?: URLSearchParams, errors?: Record<string, string>) =>
    html(c, renderForm({ title: p.title, submitLabel: p.submitLabel, action, csrf: await d.signer.csrf(p.owner, p.nodeId), shape: p.shape, textareaChars: s.textareaChars, typed, errors }), errors ? 400 : 200);

  // Origin, body and CSRF, in that order; the nonce when all hold.
  const accept = async (c: Context, p: Page, label: string): Promise<{ form: URLSearchParams; nonce: string } | Response> => {
    if (!sameSite(c, d.publicHosts)) { d.audit?.(`${label}: cross-site`, 'refused', 'form submission'); return html(c, renderMessage('Refused', 'This form can only be sent from its own page.'), 403); }
    let raw: string;
    try { raw = await readCapped(c.req.raw.body, s.bodyBytes, s.bodyTimeoutMs); } catch (e) { d.audit?.(`${label}: body`, 'refused', 'form submission'); return html(c, renderMessage('Refused', 'The form could not be read.'), e instanceof HttpError && e.status === 413 ? 413 : 400); }
    const form = new URLSearchParams(raw);
    const nonce = await d.signer.checkCsrf(form.get('_csrf'), p.owner, p.nodeId);
    if (!nonce) { d.audit?.(`${label}: csrf`, 'refused', 'form submission'); return html(c, renderMessage('Expired', 'This page has expired. Open the form again.'), 403); }
    return { form, nonce };
  };

  const settled = async (c: Context, runId: string, thanks: string, title: string): Promise<Response> => {
    const next = await settleForm({ store: d.store, workflows: d.workflows, signer: d.signer, waitMs: s.stepWaitMs, pollMs: s.pollMs }, runId).catch(() => null);
    return next ? c.redirect(next, 303) : html(c, renderMessage(title, thanks || 'Thank you. Your answer was received.'));
  };

  app.get('/forms/:wid', async (c) => {
    const wid = c.req.param('wid');
    const p = d.enabled() ? await entryPage(d, wid, c.req.query('token')).catch(() => null) : null;
    if (!p) return missing(c, wid, 'form page');
    d.audit?.(`${wid}/${p.nodeId}: shown`, 'accepted', 'form page');
    return show(c, p, c.req.query('token') ? `?token=${encodeURIComponent(c.req.query('token')!)}` : '?');
  });

  app.post('/forms/:wid', async (c) => {
    const wid = c.req.param('wid');
    const token = c.req.query('token');
    const p = d.enabled() ? await entryPage(d, wid, token).catch(() => null) : null;
    if (!p) return missing(c, wid, 'form submission');
    const got = await accept(c, p, wid);
    if (got instanceof Response) return got;
    const read = readSubmission(p.shape, got.form, { fieldChars: s.fieldChars });
    if ('errors' in read) return show(c, p, token ? `?token=${encodeURIComponent(token)}` : '?', got.form, read.errors);
    const runId = await d.runs.start({ workflowId: wid, input: { body: read.values }, scope: d.scope, actor: localOwner(), trigger: { kind: 'form', id: got.nonce }, idempotencyKey: `form:${wid}:${got.nonce}` });
    d.audit?.(`${wid}/${p.nodeId}: run ${runId}`, 'accepted', 'form submission');
    return settled(c, runId, p.thanks, p.title);
  });

  app.get('/forms/runs/:rid/:nid', async (c) => {
    const { rid, nid } = c.req.param();
    const p = d.enabled() ? await laterPage(d, rid, nid, c.req.query('t')).catch(() => null) : null;
    if (!p) return missing(c, `${rid}/${nid}`, 'form page');
    d.audit?.(`${rid}/${nid}: shown`, 'accepted', 'form page');
    return show(c, p, `?t=${encodeURIComponent(c.req.query('t')!)}`);
  });

  app.post('/forms/runs/:rid/:nid', async (c) => {
    const { rid, nid } = c.req.param();
    const p = d.enabled() ? await laterPage(d, rid, nid, c.req.query('t')).catch(() => null) : null;
    if (!p) return missing(c, `${rid}/${nid}`, 'form submission');
    const got = await accept(c, p, `${rid}/${nid}`);
    if (got instanceof Response) return got;
    const read = readSubmission(p.shape, got.form, { fieldChars: s.fieldChars });
    if ('errors' in read) return show(c, p, `?t=${encodeURIComponent(c.req.query('t')!)}`, got.form, read.errors);
    if (!(await d.runs.resumeEvent(rid, p.interruptId, read.values, `form:${got.nonce}`).catch(() => false))) return missing(c, `${rid}/${nid}`, 'form submission');
    d.audit?.(`${rid}/${nid}: answered`, 'accepted', 'form submission');
    const entry = await entryThanks(d, rid);
    return settled(c, rid, entry.thanks, entry.title);
  });

  return app;
}

async function entryThanks(d: FormDeps, rid: string): Promise<{ thanks: string; title: string }> {
  const run = await d.store.get(rid).catch(() => null);
  const def = run ? await d.workflows.version(run.workflowId, run.versionId).then((v) => v.definition).catch(() => null) : null;
  const cfg = FormConfig.safeParse(def?.nodes.find((n) => n.id === def.entry)?.config ?? {});
  return cfg.success ? { thanks: cfg.data.thanks, title: cfg.data.title } : { thanks: '', title: 'Thank you' };
}
