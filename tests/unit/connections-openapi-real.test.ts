import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest } from '../../server/src/features/connections/mapping.ts';
import { fromOpenApi } from '../../server/src/features/connections/openapi.ts';

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `../fixtures/openapi/${name}.json`), 'utf8')) as Record<string, unknown>;
const byId = (r: ReturnType<typeof fromOpenApi>) => Object.fromEntries(r.service.actions.map((a) => [a.id, a]));

describe('OpenAPI import on real public descriptions', () => {
  it('imports the Swagger Petstore (a relative server, oauth2 it cannot use, a clashing field, an octet-stream body)', () => {
    const r = fromOpenApi(fixture('petstore'));
    expect(problemsOf(r.service)).toEqual([]);
    expect(r.service.baseUrl).toBe('{origin}/api/v3');
    expect(r.service.settings?.origin?.pattern).toBeTruthy();
    const a = byId(r);
    expect(a.getpetbyid).toMatchObject({ method: 'GET', path: '/pet/{petId}' });
    expect(a.getpetbyid!.input.required).toEqual(['petId']);
    expect(a.deletepet!.risky).toBe('delete');
    expect(a.addpet).toMatchObject({ risky: 'send' });
    expect(a.uploadfile).toBeUndefined();
    expect(r.notes.join(' ')).toMatch(/server address is asked for/);
    expect(r.notes.join(' ')).toMatch(/uploadImage: skipped/);
    const req = buildRequest(r.service.baseUrl, a.getpetbyid!, { petId: 7 }, { origin: 'https://pets.test' });
    expect(req.url).toBe('https://pets.test/api/v3/pet/7');
  });

  it('imports a GitHub subset: reference parameters, allOf and oneOf types, and a note that no authentication is declared', () => {
    const r = fromOpenApi(fixture('github-subset'));
    expect(problemsOf(r.service)).toEqual([]);
    const a = byId(r);
    expect(Object.keys(a)).toEqual(expect.arrayContaining(['issues-create', 'issues-list-for-repo', 'pulls-create', 'users-get-authenticated']));
    expect(a['issues-list-for-repo']!.input.required).toEqual(['owner', 'repo']);
    expect(a['issues-create']!.input.properties.labels!.type).toBe('array');
    expect(a['issues-create']!.input.properties.title!.type).toBe('string');
    expect(a['issues-create']!.input.required).toEqual(expect.arrayContaining(['owner', 'repo', 'title']));
    expect(a['issues-create']!.risky).toBe('send');
    expect(r.notes.join(' ')).toMatch(/no authentication/);
  });

  it('imports a Stripe subset: form-encoded bodies become form actions, a body on GET is dropped, nested types are found', () => {
    const r = fromOpenApi(fixture('stripe-subset'));
    expect(problemsOf(r.service)).toEqual([]);
    const a = byId(r);
    expect(a.postrefunds!.bodyFormat).toBe('form');
    expect(a.postrefunds!.body).toMatchObject({ payment_intent: '{payment_intent}', amount: '{amount}' });
    expect(a.postcustomers!.input.properties.metadata!.type).toBe('object');
    expect(a.getcustomers!.body).toBeUndefined();
    expect(a.getcustomers!.query).toMatchObject({ limit: '{limit}', email: '{email}' });
    expect(a.deletecustomerscustomer!.risky).toBe('delete');
    expect(r.notes.join(' ')).toMatch(/GET sends none/);
    const req = buildRequest(r.service.baseUrl, a.postrefunds!, { payment_intent: 'pi_1', amount: 100 }, {});
    expect(req.url).toBe('https://api.stripe.com/v1/refunds');
    expect(req.body).toBe('amount=100&payment_intent=pi_1');
  });

  it('survives hostile structure: reference loops, prototype keys, odd path names', () => {
    const spec = {
      openapi: '3.1.0', info: { title: 'Loop' }, servers: [{ url: 'https://loop.test' }],
      components: { schemas: { A: { $ref: '#/components/schemas/B' }, B: { $ref: '#/components/schemas/A' }, Node: { type: 'object', properties: { next: { $ref: '#/components/schemas/Node' } } } } },
      paths: {
        '/loop': { post: { operationId: 'loop', requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' }, n: { $ref: '#/components/schemas/Node' }, __proto__: { type: 'string' }, constructor: { type: 'string' }, both: { type: ['null', 'integer'] } } } } } } } },
        '/odd/{a.b}': { get: { operationId: 'odd', parameters: [{ name: 'a.b', in: 'path', required: true, schema: { type: 'string' } }] } },
        '/ok': { get: { operationId: 'fine' } },
      },
    };
    const r = fromOpenApi(JSON.parse(JSON.stringify(spec).replace('"__proto__"', '"__proto__"')));
    const a = byId(r);
    expect(Object.keys(a).sort()).toEqual(['fine', 'loop']);
    expect(Object.keys(a.loop!.input.properties).sort()).toEqual(['a', 'both', 'n']);
    expect(a.loop!.input.properties.both!.type).toBe('integer');
    expect(a.loop!.input.properties.n!.type).toBe('object');
    expect(({} as Record<string, unknown>).type).toBeUndefined();
    expect(r.notes.join(' ')).toMatch(/a\.b has a name ERZA cannot use/);
  });
});

describe('Postman collection import', () => {
  const collection = {
    info: { name: 'Shop API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    variable: [{ key: 'baseUrl', value: 'https://shop.test/api' }],
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] },
    item: [{ name: 'Orders', item: [
      { name: 'List orders', request: { method: 'GET', url: { raw: '{{baseUrl}}/orders?status=open', query: [{ key: 'status', value: 'open' }, { key: 'skip', value: 'x', disabled: true }] } } },
      { name: 'Get order', request: { method: 'GET', url: { raw: '{{baseUrl}}/orders/:id' } } },
      { name: 'Create order', request: { method: 'POST', url: '{{baseUrl}}/orders', body: { mode: 'raw', raw: '{"sku": "a", "qty": 2}' } } },
    ] }],
  };

  it('goes through the OpenAPI pipeline: folders flattened, variables filled, example body fields, bearer auth', async () => {
    const { isPostman, postmanToOpenApi } = await import('../../server/src/features/connections/postman.ts');
    expect(isPostman(collection)).toBe(true);
    expect(isPostman({ openapi: '3.0.0' })).toBe(false);
    const r = fromOpenApi(postmanToOpenApi(collection));
    expect(problemsOf(r.service)).toEqual([]);
    expect(r.service.baseUrl).toBe('https://shop.test');
    expect(r.service.auth).toEqual({ kind: 'bearer' });
    const a = byId(r);
    expect(Object.keys(a).sort()).toEqual(['create-order', 'get-order', 'list-orders']);
    expect(a['list-orders']!.query).toEqual({ status: '{status}' });
    expect(a['get-order']!.input.required).toEqual(['id']);
    expect(a['create-order']).toMatchObject({ risky: 'send', body: { sku: '{sku}', qty: '{qty}' } });
    expect(a['create-order']!.input.properties.qty!.type).toBe('integer');
  });
});

describe('YAML and JSON description text', () => {
  const read = async (text: string, aliases = 20) => (await import('../../server/src/features/connections/spec-text.ts')).parseSpecText(text, aliases);

  it('reads a YAML OpenAPI description into an importable service', async () => {
    const spec = await read('openapi: 3.0.3\ninfo:\n  title: Tiny\nservers:\n  - url: https://tiny.test\npaths:\n  /things/{id}:\n    get:\n      operationId: getThing\n      parameters:\n        - {name: id, in: path, required: true, schema: {type: integer}}\n');
    expect(fromOpenApi(spec).service.actions[0]).toMatchObject({ id: 'getthing', path: '/things/{id}' });
  });

  it('refuses malformed YAML, duplicate keys and custom tags', async () => {
    await expect(read('a: [1, 2\nb: {')).rejects.toThrow();
    await expect(read('a: 1\na: 2')).rejects.toThrow(/unique|duplicate/i);
    await expect(read('a: !!js/function "function(){}"')).rejects.toThrow();
    await expect(read('a: !custom 5')).rejects.toThrow();
    await expect(read('{"a": ')).rejects.toThrow();
  });

  it('refuses an alias bomb instead of expanding it', async () => {
    const lines = ['a: &a ["x","x","x","x","x","x","x","x","x"]'];
    for (const [i, p] of 'bcdefghi'.split('').entries()) lines.push(`${p}: &${p} [${Array(9).fill(`*${i === 0 ? 'a' : 'bcdefghi'[i - 1]}`).join(',')}]`);
    await expect(read(lines.join('\n'))).rejects.toThrow(/alias|excessive/i);
  });

  it('drops prototype keys from YAML and JSON and does not pollute', async () => {
    const y = (await read('openapi: 3.0.0\n__proto__:\n  polluted: yes\nconstructor:\n  prototype:\n    polluted: yes\nok: 1')) as Record<string, unknown>;
    expect(Object.keys(y).sort()).toEqual(['ok', 'openapi']);
    const j = (await read('{"__proto__": {"polluted": true}, "ok": 1}')) as Record<string, unknown>;
    expect(Object.keys(j)).toEqual(['ok']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
