import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { parseService, problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest, dig, extract, inputProblems, render } from '../../server/src/features/connections/mapping.ts';
import { fromOpenApi, SpecError } from '../../server/src/features/connections/openapi.ts';
import { scopesFor } from '../../server/src/features/connections/oauth.ts';
import { tempDir } from '../support/fixture.ts';

const catalog = new ServiceCatalog(null);
const svc = (id: string) => catalog.get(id)!;

describe('service definitions', () => {
  it('ships the reference services, each valid and consistent', () => {
    expect(catalog.list().map((s) => s.id)).toEqual(expect.arrayContaining(['hubspot', 'stripe', 'zendesk', 'intercom', 'sendgrid', 'calendly', 'typeform', 'rss', 'postgres', 'mysql', 's3', 'airtable', 'asana', 'clickup', 'discord', 'discord-webhook', 'github', 'gitlab', 'gmail', 'jira', 'linear', 'notion', 'openai', 'shopify', 'slack', 'telegram', 'trello', 'twilio', 'whatsapp']));
    for (const s of catalog.list()) expect(problemsOf(s), s.id).toEqual([]);
  });

  it('refuses a base URL placeholder with no setting, a path name that is not an input, and a webhook with no signing secret', () => {
    const base = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../server/src/features/connections/services/jira.json'), 'utf8'));
    expect(problemsOf(parseService({ ...base, settings: undefined }).service).join(' ')).toMatch(/\{domain\}/);
    const slack = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../server/src/features/connections/services/slack.json'), 'utf8'));
    expect(problemsOf(parseService({ ...slack, signingSecret: undefined }).service).join(' ')).toMatch(/signingSecret/);
    const bad = structuredClone(base);
    bad.actions[0].path = '/rest/{nothing}';
    expect(problemsOf(parseService(bad).service).join(' ')).toMatch(/\{nothing\}/);
    expect(() => parseService({ ...base, id: 'Bad Id' })).toThrow();
    expect(() => parseService({ ...base, unknown: 1 })).toThrow();
  });

  it('keeps an imported service beside the built-in ones and never over one', () => {
    const dir = tempDir('services');
    const mine = new ServiceCatalog(path.join(dir, 'services'));
    const def = { ...svc('airtable'), id: 'my-tables', name: 'My tables' };
    mine.saveUser(def);
    expect(mine.get('my-tables')?.name).toBe('My tables');
    expect(mine.isUser('my-tables')).toBe(true);
    expect(() => mine.saveUser({ ...def, id: 'gmail' })).toThrow(/built-in/);
    mine.removeUser('my-tables');
    expect(mine.get('my-tables')).toBeUndefined();
  });

  it('asks only for the scopes of the actions chosen', () => {
    const gmail = svc('gmail');
    expect(scopesFor(gmail, ['send-email'])).toEqual(['https://www.googleapis.com/auth/gmail.send']);
    expect(scopesFor(gmail)).toHaveLength(3);
  });
});

describe('request mapping', () => {
  it('keeps the type of a whole {name}, drops a missing optional key and encodes path values', () => {
    expect(render({ a: '{n}', b: '{missing}', c: ['{x}', '{gone}'] }, { n: 3, x: 'y' })).toEqual({ a: 3, c: ['y'] });
    const gh = svc('github').actions.find((a) => a.id === 'create-issue')!;
    const req = buildRequest(svc('github').baseUrl, gh, { owner: 'a b', repo: 'r', title: 'T', labels: ['x'] }, {});
    expect(req.url).toBe('https://api.github.com/repos/a%20b/r/issues');
    expect(JSON.parse(req.body!)).toEqual({ title: 'T', labels: ['x'] });
    expect(req.headers['content-type']).toBe('application/json');
  });

  it('fills a base URL placeholder from the connection settings', () => {
    const order = svc('shopify').actions.find((a) => a.id === 'get-order')!;
    expect(buildRequest(svc('shopify').baseUrl, order, { order_id: '7' }, { shop: 'x.myshopify.com' }).url).toBe('https://x.myshopify.com/admin/api/2024-10/orders/7.json');
  });

  it('builds a base64url mail message with encoded headers', () => {
    const send = svc('gmail').actions.find((a) => a.id === 'send-email')!;
    const req = buildRequest(svc('gmail').baseUrl, send, { to: 'a@b.test', subject: 'Héllo\r\nBcc: x', body: 'Hi' }, {});
    const raw = Buffer.from(JSON.parse(req.body!).raw as string, 'base64url').toString();
    expect(raw).toContain('To: a@b.test');
    expect(raw).not.toMatch(/\r\nBcc:/);
    expect(raw).toContain('=?UTF-8?B?');
  });

  it('reads dotted paths with a field filter and an index', () => {
    const body = { payload: { headers: [{ name: 'Subject', value: 'S' }, { name: 'From', value: 'F' }] }, choices: [{ message: { content: 'hi' } }] };
    expect(dig(body, 'payload.headers[name=subject].value')).toBe('S');
    expect(dig(body, 'choices[0].message.content')).toBe('hi');
    expect(dig(body, 'nothing.here')).toBeUndefined();
    expect(extract(body, { extract: { s: 'payload.headers[name=Subject].value', z: 'zzz' } })).toEqual({ s: 'S', z: null });
  });

  it('checks an action input against its schema', () => {
    const schema = svc('github').actions.find((a) => a.id === 'comment')!.input;
    expect(inputProblems(schema, { owner: 'o', repo: 'r', issue_number: 1, body: 'x' })).toEqual([]);
    expect(inputProblems(schema, { owner: 'o', issue_number: 'one', extra: 1 }).join(' ')).toMatch(/"repo" is required.*"issue_number" must be a integer.*"extra" is not an input/);
  });
});

describe('OpenAPI import', () => {
  const spec = {
    openapi: '3.0.3', info: { title: 'Pet Store', description: 'x' },
    servers: [{ url: 'https://{region}.pets.test/v1', variables: { region: { default: 'eu' } } }],
    components: { securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X-Key' } } }, security: [{ key: [] }],
    paths: {
      '/pets/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        get: { operationId: 'getPet', summary: 'Get a pet', parameters: [{ name: 'verbose', in: 'query', schema: { type: 'boolean' } }, { name: 'x-trace', in: 'header', schema: { type: 'string' } }] },
        delete: { operationId: 'deletePet', summary: 'Remove a pet' },
      },
      '/pets': { post: { operationId: 'addPet', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/New' } } } } } },
      '/upload': { post: { operationId: 'upload', requestBody: { content: { 'application/octet-stream': { schema: { type: 'string' } } } } } },
    },
  } as Record<string, unknown>;
  (spec.components as Record<string, unknown>).schemas = { New: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, age: { type: 'integer' } } } };

  it('turns operations into actions, auth into the auth kind, and marks changes as needing approval', () => {
    const { service, notes } = fromOpenApi(spec, { sourceUrl: 'https://pets.test/openapi.json' });
    expect(service.id).toBe('pet-store');
    expect(service.baseUrl).toBe('https://{region}.pets.test/v1');
    expect(service.settings?.region?.example).toBe('eu');
    expect(service.auth).toEqual({ kind: 'api_key', in: 'header', name: 'X-Key' });
    const by = Object.fromEntries(service.actions.map((a) => [a.id, a]));
    expect(Object.keys(by).sort()).toEqual(['addpet', 'deletepet', 'getpet']);
    expect(by.getpet.input.required).toEqual(['id']);
    expect(by.getpet.query).toEqual({ verbose: '{verbose}' });
    expect(by.deletepet.risky).toBe('delete');
    expect(by.addpet).toMatchObject({ risky: 'send', body: { name: '{name}', age: '{age}' } });
    expect(by.addpet.input.required).toEqual(['name']);
    expect(notes.join(' ')).toMatch(/header parameter "x-trace"/);
    expect(notes.join(' ')).toMatch(/upload, ?|skipped/);
    expect(problemsOf(service)).toEqual([]);
  });

  it('maps an OAuth authorization-code scheme with scopes per operation', () => {
    const oauth = { ...spec, components: { securitySchemes: { o: { type: 'oauth2', flows: { authorizationCode: { authorizationUrl: 'https://auth.test/a', tokenUrl: 'https://auth.test/t', scopes: { read: 'r' } } } } } }, security: [{ o: ['read'] }], paths: { '/x': { get: { operationId: 'x', security: [{ o: ['read'] }] } } } };
    const { service } = fromOpenApi(oauth);
    expect(service.auth).toMatchObject({ kind: 'oauth2', authorizeUrl: 'https://auth.test/a', tokenUrl: 'https://auth.test/t', pkce: true });
    expect(service.actions[0].scopes).toEqual(['read']);
  });

  it('refuses what it cannot read, with a reason', () => {
    expect(() => fromOpenApi({ swagger: '2.0' })).toThrow(SpecError);
    expect(() => fromOpenApi({ openapi: '3.0.0', info: {}, paths: {} })).toThrow(/server address/);
    expect(() => fromOpenApi({ openapi: '3.0.0', info: {}, servers: [{ url: 'https://x.test' }], paths: {} })).toThrow(/No operation/);
  });
});
