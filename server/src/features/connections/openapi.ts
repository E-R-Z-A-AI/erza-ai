import { problemsOf, ServiceSchema, type ServiceAction, type ServiceDefinition } from './definition.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const KINDS = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const NAME = /^(?!__proto__$|constructor$|prototype$)[A-Za-z_][\w-]{0,63}$/;
const slug = (s: string, max = 40) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '');

export interface Imported { service: ServiceDefinition; notes: string[] }

export class SpecError extends Error {}

export function fromOpenApi(spec: unknown, opts: { sourceUrl?: string; id?: string; actionLimit?: number } = {}): Imported {
  if (!isObj(spec) || typeof spec.openapi !== 'string' || !spec.openapi.startsWith('3.')) throw new SpecError('This is not an OpenAPI 3 description (it needs an "openapi": "3.x" field). Swagger 2 files must be converted first.');
  const notes: string[] = [];
  const root = spec;
  const ref = (v: unknown, depth = 0): unknown => {
    if (!isObj(v) || typeof v.$ref !== 'string' || depth > 6) return v;
    const at = v.$ref.startsWith('#/') ? v.$ref.slice(2).split('/').reduce<unknown>((o, k) => (isObj(o) ? o[k.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), root) : undefined;
    return at === undefined ? v : ref(at, depth + 1);
  };

  const kindOf = (raw: unknown, depth = 0): string => {
    const sc = ref(raw);
    if (!isObj(sc) || depth > 4) return 'string';
    const t = Array.isArray(sc.type) ? sc.type.find((x) => x !== 'null') : sc.type;
    if (typeof t === 'string' && KINDS.has(t)) return t;
    for (const k of ['allOf', 'oneOf', 'anyOf'] as const) {
      const alts = sc[k];
      if (Array.isArray(alts)) for (const alt of alts) { const found = kindOf(alt, depth + 1); if (found !== 'string' || (isObj(ref(alt)) && (ref(alt) as Obj).type === 'string')) return found; }
    }
    return isObj(sc.properties) ? 'object' : sc.items !== undefined ? 'array' : 'string';
  };
  const shape = (raw: unknown, depth = 0): { properties: Obj; required: string[] } => {
    const sc = ref(raw);
    const out = { properties: {} as Obj, required: [] as string[] };
    if (!isObj(sc) || depth > 4) return out;
    for (const part of Array.isArray(sc.allOf) ? sc.allOf : []) { const m = shape(part, depth + 1); Object.assign(out.properties, m.properties); out.required.push(...m.required); }
    if (isObj(sc.properties)) Object.assign(out.properties, sc.properties);
    if (Array.isArray(sc.required)) out.required.push(...sc.required.map(String));
    return out;
  };

  const info = isObj(root.info) ? root.info : {};
  const title = typeof info.title === 'string' && info.title ? info.title : 'Imported service';
  const id = opts.id ?? (slug(title) || 'imported-service');
  const server = Array.isArray(root.servers) && isObj(root.servers[0]) ? root.servers[0] : {};
  let url = typeof server.url === 'string' ? server.url : '';
  if (url.startsWith('/') && opts.sourceUrl) url = new URL(url, opts.sourceUrl).toString();
  const settings: NonNullable<ServiceDefinition['settings']> = {};
  const relative = url.startsWith('/');
  const vars = isObj(server.variables) ? server.variables : {};
  url = url.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const key = name.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, 'v');
    const v = isObj(vars[name]) ? vars[name] : {};
    settings[key] = { label: name, ...(typeof v.default === 'string' ? { example: v.default.slice(0, 100) } : {}) };
    return `{${key}}`;
  });
  if (relative) {
    settings.origin = { label: 'Server address', pattern: '^https?://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?$', example: 'https://api.example.com' };
    url = `{origin}${url}`;
    notes.push('The description gives only a path as its server, so the server address is asked for when connecting.');
  }
  if (!/^(https?:\/\/|\{origin\})/i.test(url)) throw new SpecError('The description names no server address starting with http:// or https://; add one under "servers".');

  const schemes = isObj(root.components) && isObj(root.components.securitySchemes) ? root.components.securitySchemes : {};
  const wanted = Array.isArray(root.security) && root.security.length && isObj(root.security[0]) ? Object.keys(root.security[0])[0] : Object.keys(schemes)[0];
  const scheme = wanted ? ref(schemes[wanted]) : undefined;
  let auth: ServiceDefinition['auth'] = { kind: 'none' };
  if (isObj(scheme)) {
    if (scheme.type === 'http' && String(scheme.scheme).toLowerCase() === 'bearer') auth = { kind: 'bearer' };
    else if (scheme.type === 'http' && String(scheme.scheme).toLowerCase() === 'basic') auth = { kind: 'basic' };
    else if (scheme.type === 'apiKey' && (scheme.in === 'header' || scheme.in === 'query') && typeof scheme.name === 'string') auth = { kind: 'api_key', in: scheme.in, name: scheme.name };
    else if (scheme.type === 'oauth2' && isObj(scheme.flows) && isObj(scheme.flows.authorizationCode) && typeof scheme.flows.authorizationCode.authorizationUrl === 'string' && typeof scheme.flows.authorizationCode.tokenUrl === 'string') {
      auth = { kind: 'oauth2', authorizeUrl: scheme.flows.authorizationCode.authorizationUrl, tokenUrl: scheme.flows.authorizationCode.tokenUrl, pkce: true, scopeSeparator: ' ', tokenAuth: 'body' };
    } else notes.push(`The security scheme "${wanted}" is of a kind ERZA cannot sign in with (${String(scheme.type)}); the service was imported without authentication, so add it by hand.`);
  }

  if (!wanted) notes.push('The description declares no authentication; the service was imported without it, so add it by hand if the API needs a key.');
  const actions: ServiceAction[] = [];
  const used = new Set<string>();
  const limit = opts.actionLimit ?? 100;
  const paths = isObj(root.paths) ? root.paths : {};
  outer: for (const [path, rawItem] of Object.entries(paths)) {
    const item = ref(rawItem);
    if (!isObj(item) || !path.startsWith('/')) continue;
    for (const method of METHODS) {
      const op = ref(item[method]);
      if (!isObj(op)) continue;
      if (actions.length >= limit) { notes.push(`Only the first ${limit} operations were imported.`); break outer; }
      const label = `${method.toUpperCase()} ${path}`;
      const properties: Record<string, Obj> = {};
      const required: string[] = [];
      const query: Obj = {};
      const params = [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])].map((p) => ref(p)).filter(isObj);
      for (const p of params) {
        const name = typeof p.name === 'string' ? p.name : '';
        if (!NAME.test(name) || (p.in !== 'path' && p.in !== 'query')) { if (p.in === 'header' || p.in === 'cookie') notes.push(`${label}: the ${String(p.in)} parameter "${name}" was left out.`); continue; }
        const type = kindOf(p.schema);
        properties[name] = { type, ...(typeof p.description === 'string' ? { description: p.description.slice(0, 500) } : {}) };
        if (p.in === 'path' || p.required === true) required.push(name);
        if (p.in === 'query') query[name] = `{${name}}`;
      }
      let body: unknown;
      const content = isObj(ref(op.requestBody)) ? (ref(op.requestBody) as Obj).content : undefined;
      let bodyFormat: ServiceAction['bodyFormat'];
      if (isObj(content)) {
        const entries = Object.entries(content);
        const found = entries.find(([k]) => k.includes('json')) ?? entries.find(([k]) => k.includes('x-www-form-urlencoded'));
        const schema = found && isObj(found[1]) ? shape(found[1].schema) : undefined;
        if (method === 'get' || method === 'delete') notes.push(`${label}: its request body was left out; ${method.toUpperCase()} sends none.`);
        else if (found && schema && Object.keys(schema.properties).length) {
          const bodyOf: Obj = {};
          for (const [k, rawP] of Object.entries(schema.properties)) {
            const sp = ref(rawP);
            if (!NAME.test(k) || properties[k]) { notes.push(`${label}: the body field "${k}" was left out (name clash or unusual name).`); continue; }
            properties[k] = { type: kindOf(sp), ...(isObj(sp) && typeof sp.description === 'string' ? { description: sp.description.slice(0, 500) } : {}) };
            bodyOf[k] = `{${k}}`;
            if (schema.required.includes(k)) required.push(k);
          }
          body = bodyOf;
          if (found[0].includes('x-www-form-urlencoded')) bodyFormat = 'form';
        } else { notes.push(`${label}: skipped, its request body is not a JSON or form object ERZA can map.`); continue; }
      }
      const lost = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!).filter((n) => !Object.hasOwn(properties, n));
      if (lost.length) { notes.push(`${label}: skipped, its path parameter ${lost.join(', ')} has a name ERZA cannot use.`); continue; }
      const base = typeof op.operationId === 'string' && op.operationId ? slug(op.operationId) : slug(`${method}-${path}`);
      let aid = base.length >= 2 ? base : `op-${actions.length + 1}`;
      while (used.has(aid)) aid = `${aid.slice(0, 36)}-${actions.length + 1}`;
      used.add(aid);
      const sec = Array.isArray(op.security) && isObj(op.security[0]) ? Object.values(op.security[0]).flat().map(String) : [];
      const text = (typeof op.summary === 'string' && op.summary) || (typeof op.operationId === 'string' && op.operationId) || label;
      actions.push({
        id: aid, title: text.slice(0, 80), summary: (typeof op.description === 'string' && op.description ? op.description.split(/\n/)[0] : text).slice(0, 300),
        method: method.toUpperCase() as ServiceAction['method'], path, ...(Object.keys(query).length ? { query } : {}), ...(body === undefined ? {} : { body }), ...(bodyFormat ? { bodyFormat } : {}),
        input: { type: 'object', properties: properties as never, ...(required.length ? { required: [...new Set(required)] } : {}) },
        ...(auth.kind === 'oauth2' && sec.length ? { scopes: sec } : {}),
        ...(method === 'delete' ? { risky: 'delete' as const } : method === 'get' ? {} : { risky: 'send' as const }),
      });
    }
  }
  if (!actions.length) throw new SpecError('No operation could be imported from this description.');
  if (actions.some((a) => a.risky)) notes.push('Every operation that changes something is marked as needing your approval; remove that for the ones you trust.');

  const docs = isObj(root.externalDocs) && typeof root.externalDocs.url === 'string' ? root.externalDocs.url : opts.sourceUrl ?? url.replace(/\{[^}]+\}/g, 'example');
  const parsed = ServiceSchema.safeParse({ id, name: title.slice(0, 60), category: 'custom', icon: 'plug', docs: /^https?:\/\//.test(docs) ? docs : url.replace(/\{[^}]+\}/g, 'example'), baseUrl: url, ...(Object.keys(settings).length ? { settings } : {}), auth, actions, triggers: [] });
  if (!parsed.success) throw new SpecError(`The description could not be turned into a service: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const problems = problemsOf(parsed.data);
  if (problems.length) throw new SpecError(problems.join(' '));
  return { service: parsed.data, notes };
}
