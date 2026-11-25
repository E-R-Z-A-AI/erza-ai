type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const kind = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'string' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v === 'boolean' ? 'boolean' : typeof v === 'object' ? 'object' : 'string');

export const isPostman = (v: unknown): boolean => isObj(v) && isObj(v.info) && typeof v.info.schema === 'string' && v.info.schema.includes('getpostman.com/json/collection/v2.1');

// A Postman Collection v2.1 as a small OpenAPI document, so it goes through the same importer: folders are flattened, {{variables}} are filled from the collection, a JSON body example gives the body fields.
export function postmanToOpenApi(c: Obj): Obj {
  const vars: Record<string, string> = Object.fromEntries((Array.isArray(c.variable) ? c.variable : []).filter(isObj).map((v) => [String(v.key), String(v.value ?? '')]));
  const fill = (s: string) => s.replace(/\{\{([^}]+)\}\}/g, (m, k: string) => vars[k] ?? m);
  const paths: Obj = {};
  const used = new Set<string>();
  let origin = '';

  const add = (name: string, req: Obj) => {
    const rawUrl = fill(typeof req.url === 'string' ? req.url : isObj(req.url) && typeof req.url.raw === 'string' ? req.url.raw : '');
    const m = /^(https?:\/\/[^/?#]+)?([^?#]*)/.exec(rawUrl.replace(/^\{\{[^}]+\}\}/, ''));
    if (m?.[1] && !origin) origin = m[1];
    const parameters: Obj[] = [];
    const path = (m?.[2] ?? '/').replace(/\/:([A-Za-z_]\w*)/g, '/{$1}').replace(/\{\{([A-Za-z_]\w*)\}\}/g, '{$1}') || '/';
    for (const p of path.matchAll(/\{([A-Za-z_]\w*)\}/g)) parameters.push({ name: p[1], in: 'path', required: true, schema: { type: 'string' } });
    for (const q of isObj(req.url) && Array.isArray(req.url.query) ? req.url.query : []) if (isObj(q) && typeof q.key === 'string' && !q.disabled) parameters.push({ name: q.key, in: 'query', schema: { type: 'string' } });
    const op: Obj = { operationId: slug(name) || 'request', summary: name, parameters };
    const body = isObj(req.body) && req.body.mode === 'raw' && typeof req.body.raw === 'string' ? req.body.raw : '';
    if (body) {
      try {
        const example: unknown = JSON.parse(body);
        if (isObj(example)) op.requestBody = { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(Object.entries(example).map(([k, v]) => [k, { type: kind(v) }])) } } } };
      } catch { /* a body that is not JSON is left out */ }
    }
    let id = String(op.operationId);
    while (used.has(id)) id = `${id}-${used.size}`;
    used.add(id);
    op.operationId = id;
    const method = String(req.method ?? 'GET').toLowerCase();
    paths[path] = { ...(isObj(paths[path]) ? paths[path] : {}), [method]: op };
  };
  const visit = (items: unknown) => {
    for (const it of Array.isArray(items) ? items : []) {
      if (!isObj(it)) continue;
      if (Array.isArray(it.item)) visit(it.item);
      else if (isObj(it.request)) add(String(it.name ?? 'request'), it.request);
    }
  };
  visit(c.item);

  const auth = isObj(c.auth) ? String(c.auth.type) : '';
  const schemes: Obj = auth === 'bearer' ? { bearer: { type: 'http', scheme: 'bearer' } } : auth === 'basic' ? { basic: { type: 'http', scheme: 'basic' } } : {};
  return {
    openapi: '3.0.3', info: { title: isObj(c.info) && typeof c.info.name === 'string' ? c.info.name : 'Postman collection' }, servers: [{ url: origin || '/' }],
    ...(Object.keys(schemes).length ? { components: { securitySchemes: schemes }, security: [{ [Object.keys(schemes)[0]!]: [] }] } : {}), paths,
  };
}
