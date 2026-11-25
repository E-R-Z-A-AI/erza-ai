import { z } from 'zod';
import { CODE_CONNECTORS } from './sdk/registry.ts';

const slug = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, 'lowercase letters, digits and -, starting with a letter');
const text = (max: number) => z.string().min(1).max(max);
const url = z.string().max(500).regex(/^https?:\/\//i, 'starts with http:// or https://');
const base = z.string().max(500).regex(/^(https?|postgres|mysql):\/\/|^\{[a-z][a-z0-9_]*\}/i, 'starts with http://, https://, postgres:// or a {setting}');
const Token = z.strictObject({ param: text(64), path: text(120), match: z.string().max(120).optional() });
const templates = z.record(z.string().min(1).max(128), z.unknown());
const headerName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
// A captured header lands in workflow output, so headers that carry a login or a session are never captured.
const CREDENTIAL_HEADERS = new Set(['set-cookie', 'cookie', 'authorization', 'proxy-authorization', 'www-authenticate', 'proxy-authenticate', 'x-api-key', 'x-amz-security-token']);
const capturedHeader = headerName.refine((h) => !CREDENTIAL_HEADERS.has(h), 'this header can carry a login and is never captured');

export const RiskSchema = z.enum(['send', 'delete', 'share', 'pay', 'publish']);
export type Risk = z.infer<typeof RiskSchema>;
// What a risky action would do, as the approval question says it.
export const RISK_TEXT: Record<Risk, string> = { send: 'send something to other people', delete: 'delete or cancel something', share: 'share or publish something', pay: 'spend or move money', publish: 'publish something publicly' };

const Bucket = z.strictObject({ perMinute: z.int().min(1).optional(), perDay: z.int().min(1).optional() });
export const LimitsSchema = z.strictObject({
  buckets: z.record(slug, Bucket).refine((b) => 'default' in b, 'a "default" bucket is required'),
  concurrent: z.int().min(1).max(32).default(4),
  retry: z.strictObject({
    statuses: z.array(z.int().min(400).max(599)).max(8).default([429, 503]),
    headers: z.array(headerName).max(4).default(['retry-after']),
  }).default({ statuses: [429, 503], headers: ['retry-after'] }),
});
export type Limits = z.infer<typeof LimitsSchema>;

export const PaginateSchema = z.strictObject({
  mode: z.enum(['page', 'offset', 'cursor']),
  param: text(40),
  size: z.strictObject({ param: text(40), value: z.int().min(1).max(1000) }).optional(),
  itemsPath: text(120),
  nextPath: z.string().max(120).optional(),
});

export const NetworkSchema = z.strictObject({
  // A code connector lists every host it may reach; {setting} placeholders are filled from the connection.
  hosts: z.array(z.string().regex(/^(\*\.)?[a-z0-9.{}_-]{3,120}$/)).max(8),
  privateHosts: z.boolean().default(false),
});

export const InputSchema = z.strictObject({
  type: z.literal('object'),
  properties: z.record(z.string().regex(/^[A-Za-z_][\w-]{0,63}$/), z.looseObject({ type: z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object', 'file']), title: z.string().max(120).optional(), description: z.string().max(500).optional() })),
  required: z.array(z.string()).optional(),
});
export type InputSchema = z.infer<typeof InputSchema>;

export const AuthSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('oauth2'), authorizeUrl: url, tokenUrl: url, revokeUrl: url.optional(), pkce: z.boolean(),
    scopeSeparator: z.string().max(2).default(' '), authorizeParams: z.record(z.string(), z.string()).optional(), tokenAuth: z.enum(['body', 'basic']).default('body'),
  }),
  z.strictObject({ kind: z.literal('api_key'), in: z.enum(['header', 'query', 'path']), name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), prefix: z.string().max(32).optional(), alsoBearer: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('bearer') }),
  z.strictObject({ kind: z.literal('basic'), labels: z.strictObject({ username: text(60), password: text(60) }).optional(), query: z.strictObject({ user: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), pass: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).optional() }),
  z.strictObject({ kind: z.literal('aws_sigv4'), service: z.string().regex(/^[a-z0-9-]{1,20}$/).default('s3'), labels: z.strictObject({ username: text(60), password: text(60) }).optional() }),
  z.strictObject({ kind: z.literal('none') }),
]);

export const ActionSchema = z.strictObject({
  id: slug, title: text(80), summary: text(300),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().regex(/^\//).max(300),
  query: templates.optional(), headers: z.record(z.string(), z.string()).optional(), body: z.unknown().optional(),
  bodyFormat: z.enum(['json', 'form', 'text']).optional(),
  graphql: z.strictObject({ query: z.string().min(1).max(4000), variables: z.unknown().optional() }).optional(),
  db: z.enum(['read', 'write']).optional(),
  local: z.literal('presign-get').optional(),
  input: InputSchema,
  scopes: z.array(z.string().min(1).max(300)).max(20).optional(),
  risky: RiskSchema.optional(),
  bucket: slug.optional(),
  // Safe to repeat after a 5xx or a network error.
  idempotent: z.boolean().optional(),
  // The output holds text written by other people.
  untrusted: z.boolean().optional(),
  paginate: PaginateSchema.optional(),
  // A field can also take a list and keep a few fields of each item: { from: 'web.results', each: { title: 'title', url: 'url' } }.
  output: z.strictObject({ extract: z.union([z.string(), z.record(z.string(), z.union([z.string(), z.strictObject({ from: z.string().min(1).max(120), each: z.record(z.string(), z.string().min(1).max(120)) })]))]).optional(), schema: z.record(z.string(), z.unknown()).optional(), headers: z.array(capturedHeader).max(4).optional() }).optional(),
  // download: the answer is stored as a file; upload: the named file input is the request body.
  files: z.strictObject({ download: z.literal(true).optional(), upload: z.strictObject({ param: z.string().regex(/^[A-Za-z_][\w-]{0,63}$/), as: z.enum(['raw', 'multipart']), field: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional() }).optional() }).optional(),
});
export type ServiceAction = z.infer<typeof ActionSchema>;

const hmac = <S extends 'hmac-sha256' | 'hmac-sha1' | 'timestamped-v1'>(scheme: S) => z.strictObject({
  scheme: z.literal(scheme), header: z.string().min(1).max(64), prefix: z.string().max(16).optional(), signed: z.string().min(1).max(200),
  timestampHeader: z.string().min(1).max(64).optional(), encoding: z.enum(['hex', 'base64']).default('hex'),
});
const Verify = z.discriminatedUnion('scheme', [hmac('hmac-sha256'), hmac('hmac-sha1'), hmac('timestamped-v1'), z.strictObject({ scheme: z.literal('token'), header: z.string().min(1).max(64) })]);
export type Verify = z.infer<typeof Verify>;

export const TriggerSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('webhook'), id: slug, title: text(80), summary: text(300), scopes: z.array(z.string()).max(20).optional(),
    event: z.strictObject({ from: z.enum(['header', 'body']), name: text(120), equals: text(120) }),
    verify: Verify,
    handshake: z.strictObject({ kind: z.literal('hub-challenge') }).optional(),
    challenge: z.strictObject({ whenPath: text(120), equals: text(60), replyPath: text(120) }).optional(),
    // raw: a hash of the signed body, for a service whose deliveries carry no id of their own.
    deliveryId: z.union([z.strictObject({ from: z.enum(['header', 'body']), name: text(120) }), z.strictObject({ from: z.literal('raw') })]),
  }),
  z.strictObject({
    kind: z.literal('polling'), id: slug, title: text(80), summary: text(300), scopes: z.array(z.string()).max(20).optional(),
    request: z.strictObject({ method: z.enum(['GET', 'POST']).optional(), path: z.string().regex(/^\//).max(300), query: templates.optional(), headers: z.record(z.string(), z.string()).optional(), body: z.unknown().optional() }),
    watch: z.strictObject({ table: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), column: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/) }).optional(),
    itemsPath: z.string().max(120).optional(), idPath: text(120),
    cursor: Token.extend({
      from: z.enum(['item', 'last', 'body']).default('item'),
      start: z.strictObject({ path: z.string().regex(/^\//).max(300), query: templates.optional(), valuePath: text(120) }).optional(),
      page: Token.optional(),
      seedStatus: z.int().min(100).max(599).optional(),
    }).optional(),
    tail: z.int().min(1).optional(), intervalMs: z.int().min(1).optional(),
  }),
]);
export type ServiceTrigger = z.infer<typeof TriggerSchema>;

export const ServiceSchema = z.strictObject({
  id: slug, name: text(60), category: slug, icon: slug, brand: slug.optional(), docs: url,
  summary: z.string().max(300).optional(),
  baseUrl: base,
  transport: z.enum(['http', 'postgres', 'mysql', 'code']).default('http'),
  settings: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.strictObject({ label: text(60), pattern: z.string().max(100).optional(), example: z.string().max(100).optional(), optional: z.boolean().optional() })).optional(),
  auth: AuthSchema,
  setup: z.strictObject({ console: url, steps: z.array(text(400)).min(1).max(12) }).optional(),
  signingSecret: z.strictObject({ label: text(60), help: text(300) }).optional(),
  verifyToken: z.strictObject({ label: text(60), help: text(300) }).optional(),
  check: z.strictObject({ path: z.string().regex(/^\//).max(300) }).optional(),
  failure: z.strictObject({ path: text(120), equals: z.unknown().optional(), messagePath: z.string().max(120).optional() }).optional(),
  actions: z.array(ActionSchema).max(100),
  triggers: z.array(TriggerSchema).max(20).default([]),
  limits: LimitsSchema.optional(),
  network: NetworkSchema.optional(),
  noTriggerReason: z.string().max(300).optional(),
  noLimitReason: z.string().max(300).optional(),
});
export type ServiceDefinition = z.infer<typeof ServiceSchema>;

// codeIds: the registered code connectors; a 'code' service without one is refused.
export function problemsOf(def: ServiceDefinition, codeIds: ReadonlySet<string> = new Set(CODE_CONNECTORS.map((c) => c.definition.id))): string[] {
  const out: string[] = [];
  const placeholders = [...def.baseUrl.matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1]);
  for (const p of placeholders) if (!def.settings?.[p]) out.push(`The base URL names {${p}} but the service declares no setting for it.`);
  for (const p of placeholders) if (def.settings?.[p]?.optional) out.push(`The base URL needs {${p}}, so that setting cannot be optional.`);
  const dup = (ids: string[], what: string) => { const seen = new Set<string>(); for (const i of ids) { if (seen.has(i)) out.push(`Two ${what} are called "${i}".`); seen.add(i); } };
  dup(def.actions.map((a) => a.id), 'actions');
  dup(def.triggers.map((t) => t.id), 'triggers');
  for (const a of def.actions) {
    if (a.graphql && a.body !== undefined) out.push(`${a.id}: an action has a body or a graphql query, not both.`);
    for (const r of a.input.required ?? []) if (!a.input.properties[r]) out.push(`${a.id}: required input "${r}" is not a property.`);
    for (const m of a.path.matchAll(/\{\+?([A-Za-z_][\w-]*)\}/g)) if (!a.input.properties[m[1]] && !def.settings?.[m[1]]) out.push(`${a.id}: the path names {${m[1]}}, which is neither an input nor a setting.`);
  }
  for (const a of def.actions) if ((a.db || a.local) && !(a.db ? def.transport === 'postgres' || def.transport === 'mysql' : def.auth.kind === 'aws_sigv4')) out.push(`${a.id}: ${a.db ? 'a database action needs transport "postgres" or "mysql"' : 'a local presign action needs aws_sigv4 auth'}.`);
  if ((def.transport === 'postgres' || def.transport === 'mysql') && def.actions.some((a) => !a.db)) out.push('Every action of a database service needs a "db" mode.');
  if (def.transport === 'code' && !def.network) out.push('A code connector needs a "network" entry listing every host it may reach.');
  if (def.transport === 'code' && !codeIds.has(def.id)) out.push(`No code connector is registered for "${def.id}".`);
  for (const a of def.actions) {
    if (a.bucket && !def.limits?.buckets[a.bucket]) out.push(`${a.id}: the bucket "${a.bucket}" is not in limits.buckets.`);
    if (a.paginate?.mode === 'cursor' && !a.paginate.nextPath) out.push(`${a.id}: cursor paging needs a nextPath.`);
  }
  if (def.triggers.some((t) => t.kind === 'webhook') && !def.signingSecret) out.push('A webhook trigger needs a signingSecret entry, so the person can give ERZA the secret that signs deliveries.');
  if (def.triggers.some((t) => t.kind === 'webhook' && t.handshake) && !def.verifyToken) out.push('A webhook handshake needs a verifyToken entry.');
  return out;
}

// No pattern falls back to the plain-value rule of setSettings, which is safe; a pattern must refuse what could move the host or port.
// A path after the host (a WordPress in a subfolder) cannot move it, so only a leading slash is refused.
const UNSAFE = ['/a', '//a', 'a@b', '@a', 'a:80', 'a b', 'a\\b', 'a?b', 'a#b', 'a%2fb'];
export function safeHostPattern(pattern: string | undefined): boolean {
  if (pattern === undefined) return true;
  try { const re = new RegExp(pattern); return UNSAFE.every((v) => !re.test(v)); } catch { return false; }
}

export const parseService = (raw: unknown, codeIds?: ReadonlySet<string>): { service: ServiceDefinition; problems: string[] } => {
  const service = ServiceSchema.parse(raw);
  return { service, problems: problemsOf(service, codeIds) };
};

export const scopesOf = (item: { scopes?: string[] | undefined }): string[] => item.scopes ?? [];

export const riskOf = (def: ServiceDefinition, actionId: string): Risk | null => def.actions.find((a) => a.id === actionId)?.risky ?? null;

export const actionScopes = (def: ServiceDefinition, actionId: string): string[] => scopesOf(def.actions.find((a) => a.id === actionId) ?? {});

// With settings, a {setting} host is filled from the connection; without, it is skipped. A code connector adds its network hosts.
export function hostsOf(def: ServiceDefinition, settings?: Readonly<Record<string, string>>): string[] {
  const fill = (u: string) => (settings ? u.replace(/\{([a-z][a-z0-9_]*)\}/g, (m, k: string) => settings[k] ?? m) : u);
  const hosts = new Set<string>();
  for (const u of [def.baseUrl, ...(def.auth.kind === 'oauth2' ? [def.auth.tokenUrl, def.auth.revokeUrl ?? ''] : [])]) {
    const h = fill(u).replace(/^(https?|postgres|mysql):\/\//i, '').split(/[/:?#]/)[0];
    if (h && !h.includes('{')) hosts.add(h.toLowerCase());
  }
  for (const h of def.network?.hosts ?? []) { const f = fill(h); if (!f.includes('{')) hosts.add(f.toLowerCase()); }
  return [...hosts].sort();
}
