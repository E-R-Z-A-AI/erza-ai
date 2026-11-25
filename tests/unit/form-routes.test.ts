import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { FORM_CSP } from '../../server/src/features/workflows/triggers/forms/render.ts';
import { formRoutes, type FormDeps } from '../../server/src/features/workflows/triggers/forms/routes.ts';
import { FormSigner } from '../../server/src/features/workflows/triggers/forms/signer.ts';

const EVIL = '<script>alert(1)</script>';
const inputs = {
  type: 'object', required: ['name'],
  properties: {
    name: { type: 'string', title: `Name ${EVIL}`, default: '"><img src=x onerror=alert(1)>' },
    kind: { type: 'string', enum: ['a', 'javascript:alert(1)'] },
    note: { type: 'string', maxLength: 500 },
    n: { type: 'integer' },
    ok: { type: 'boolean' },
  },
};

function setup(o: { entry?: Record<string, unknown>; enabled?: boolean; page?: boolean; now?: () => number } = {}) {
  const runs = new Map<string, { id: string; workflowId: string; versionId: string; status: string; input: unknown; key: string }>();
  const interrupts: { id: string; runId: string; nodeId: string; interrupt: { waits: { kind: 'event' } } }[] = [];
  const resumed: { runId: string; value: unknown }[] = [];
  const audit: string[] = [];
  const def = {
    entry: 'start', inputs,
    nodes: [
      { id: 'start', type: 'trigger.form', config: { title: `Request ${EVIL}`, ...o.entry } },
      { id: 'more', type: 'form.page', config: { title: 'More', fields: { email: { type: 'string', format: 'email' } }, required: ['email'], output: 'more' } },
    ],
  };
  const deps: FormDeps = {
    enabled: () => o.enabled ?? true, scope: PERSONAL_SCOPE,
    workflows: { get: async () => ({ workflow: { publishedVersionId: 'v1', active: true } }), version: async () => ({ definition: def }) } as never,
    runs: {
      start: async (r: { input: unknown; idempotencyKey: string }) => {
        const held = [...runs.values()].find((x) => x.key === r.idempotencyKey);
        if (held) return held.id;
        const id = `run${runs.size + 1}`;
        runs.set(id, { id, workflowId: 'w1', versionId: 'v1', status: o.page ? 'waiting' : 'finished', input: r.input, key: r.idempotencyKey });
        if (o.page) interrupts.push({ id: `i-${id}`, runId: id, nodeId: 'more', interrupt: { waits: { kind: 'event' } } });
        return id;
      },
      resumeEvent: async (runId: string, interruptId: string, value: unknown) => {
        const at = interrupts.findIndex((i) => i.id === interruptId);
        if (at < 0) return false;
        interrupts.splice(at, 1);
        resumed.push({ runId, value });
        runs.get(runId)!.status = 'finished';
        return true;
      },
    } as never,
    store: { get: async (id: string) => runs.get(id) ?? null, interruptsOf: async (id: string) => interrupts.filter((i) => i.runId === id) } as never,
    signer: new FormSigner(async () => 'k'.repeat(64), 60_000, o.now),
    secret: async (n) => (n === 'FORM_TOKEN' ? 'tok-123' : null),
    publicHosts: ['hooks.example.com'],
    settings: { maxFields: 50, fieldChars: 1_000, textareaChars: 200, stepWaitMs: 50, pollMs: 5, bodyBytes: 10_000, bodyTimeoutMs: 1_000 },
    audit: (detail, outcome, action) => audit.push(`${action} ${outcome} ${detail}`),
  };
  const app = new Hono();
  app.route('/', formRoutes(deps));
  return { app, runs, resumed, audit, interrupts };
}

const host = { host: 'localhost:4517' };
const csrfOf = (html: string) => /name="_csrf" value="([^"]+)"/.exec(html)![1];
const post = (app: Hono, path: string, form: Record<string, string>, headers: Record<string, string> = {}) =>
  app.request(path, { method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', ...host, ...headers } });
const open = async (app: Hono, path = '/forms/w1') => { const res = await app.request(path, { headers: host }); return { res, html: await res.text() }; };

describe('form pages', () => {
  it('render every field type escaped, with no script and the pinned CSP', async () => {
    const { res, html } = await open(setup().app);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe(FORM_CSP);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain('value="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('value="javascript:alert(1)"');
    expect(html).toMatch(/type="number"[^>]*step="1"/);
    expect(html).toContain('<textarea');
    expect(html).toContain('type="checkbox"');
  });

  it('a valid submit starts one run with the values as inputs.body; the same page sent again starts none', async () => {
    const { app, runs } = setup();
    const csrf = csrfOf((await open(app)).html);
    const first = await post(app, '/forms/w1', { _csrf: csrf, name: EVIL, n: '4', extra: 'dropped' });
    expect(first.status).toBe(200);
    const page = await first.text();
    expect(page).toContain('Thank you');
    expect(page).not.toContain('<script>');
    await post(app, '/forms/w1', { _csrf: csrf, name: 'Again' });
    expect([...runs.values()].map((r) => r.input)).toEqual([{ body: { name: EVIL, n: 4, ok: false } }]);
  });

  it('refuses a submit without, with a forged or with an expired CSRF token, cross-site, or from a foreign origin, and starts nothing', async () => {
    let t = 1_000;
    const { app, runs, audit } = setup({ now: () => t });
    const csrf = csrfOf((await open(app)).html);
    expect((await post(app, '/forms/w1', { name: 'A' })).status).toBe(403);
    expect((await post(app, '/forms/w1', { _csrf: `${csrf.slice(0, -2)}xx`, name: 'A' })).status).toBe(403);
    expect((await post(app, '/forms/w1', { _csrf: csrf, name: 'A' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post(app, '/forms/w1', { _csrf: csrf, name: 'A' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(app, '/forms/w1', { _csrf: csrf, name: 'A' }, { origin: 'null' })).status).toBe(403);
    t += 120_000;
    expect((await post(app, '/forms/w1', { _csrf: csrf, name: 'A' })).status).toBe(403);
    expect(runs.size).toBe(0);
    expect(audit.join('\n')).not.toContain(csrf);
  });

  it('accepts the origin of a listed tunnel host', async () => {
    const { app, runs } = setup();
    const csrf = csrfOf((await open(app)).html);
    expect((await post(app, '/forms/w1', { _csrf: csrf, name: 'A' }, { origin: 'https://hooks.example.com' })).status).toBe(200);
    expect(runs.size).toBe(1);
  });

  it('sends a page with errors back with what was typed, and starts nothing', async () => {
    const { app, runs } = setup();
    const csrf = csrfOf((await open(app)).html);
    const res = await post(app, '/forms/w1', { _csrf: csrf, n: 'four', note: 'kept text' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Fill this in.');
    expect(html).toContain('kept text');
    expect(runs.size).toBe(0);
  });

  it('token access: no or a wrong token answers like no form at all', async () => {
    const { app } = setup({ entry: { access: 'token', secret: 'FORM_TOKEN' } });
    expect((await open(app)).res.status).toBe(404);
    expect((await open(app, '/forms/w1?token=nope')).res.status).toBe(404);
    const ok = await open(app, '/forms/w1?token=tok-123');
    expect(ok.res.status).toBe(200);
    expect(ok.html).toContain('action="?token=tok-123"');
  });

  it('is off, answering 404, while forms are switched off', async () => {
    expect((await open(setup({ enabled: false }).app)).res.status).toBe(404);
  });

  it('a two-page flow: the submit goes 303 to the signed page, which resumes the run once with its values', async () => {
    const { app, resumed } = setup({ page: true });
    const first = await post(app, '/forms/w1', { _csrf: csrfOf((await open(app)).html), name: 'A' });
    expect(first.status).toBe(303);
    const next = first.headers.get('location')!;
    expect(next).toMatch(/^\/forms\/runs\/run1\/more\?t=/);
    expect((await open(app, next.replace(/t=[^&]+/, 't=forged'))).res.status).toBe(404);
    expect((await open(app, next.replace('run1', 'run2'))).res.status).toBe(404);
    const page = await open(app, next);
    expect(page.res.status).toBe(200);
    const done = await post(app, next, { _csrf: csrfOf(page.html), email: 'a@b.co' });
    expect(done.status).toBe(200);
    expect(resumed).toEqual([{ runId: 'run1', value: { email: 'a@b.co' } }]);
    expect((await open(app, next)).res.status).toBe(404);
  });

  it('a CSRF token from the first page does not work on a later page', async () => {
    const { app } = setup({ page: true });
    const firstCsrf = csrfOf((await open(app)).html);
    const next = (await post(app, '/forms/w1', { _csrf: firstCsrf, name: 'A' })).headers.get('location')!;
    expect((await post(app, next, { _csrf: firstCsrf, email: 'a@b.co' })).status).toBe(403);
  });
});
