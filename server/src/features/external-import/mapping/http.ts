import { isIP } from 'node:net';
import { classifyAddress } from '../../../shared/net-guard/index.ts';
import { DROPPED } from '../source/scan.ts';
import { importSecretName } from './credentials.ts';
import { listOf, NotMapped, param, type NodeMapping, type TranslateContext } from './types.ts';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const HEADER = /^[A-Za-z0-9-]{1,64}$/;
const LOCAL_NAME = /(^|\.)(localhost|local|internal|localdomain|home|lan)$/i;

// An address an import never grants: not http(s), this computer, a private network or a cloud metadata address.
export function unsafeAddress(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return 'its address is not a full http or https address'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'its address is not http or https';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? classifyAddress(host) !== 'public' : LOCAL_NAME.test(host) || !host.includes('.')) return 'its address points at this computer or a private network, which an import never grants';
  return null;
}

function auth(n: { parameters: Record<string, unknown> }, cx: TranslateContext, headers: Record<string, string>, notes: string[]): void {
  const kind = String(param(n.parameters, 'authentication') ?? 'none');
  if (kind === 'none') return;
  if (kind === 'predefinedCredentialType') {
    const type = String(param(n.parameters, 'nodeCredentialType') ?? 'a service');
    const c = cx.credential(type);
    throw new NotMapped(c.kind === 'connection' ? `it signs in with a ${c.service} account; connect ${c.service} and use its service step instead` : `it signs in with a ${type} account, which has no counterpart in an HTTP step`);
  }
  const generic = String(param(n.parameters, 'genericAuthType') ?? '');
  const secret = `{{secret.${importSecretName(generic || 'auth', cx.id)}}}`;
  if (generic === 'httpBearerAuth') headers.Authorization = `Bearer ${secret}`;
  else if (generic === 'httpBasicAuth') { headers.Authorization = `Basic ${secret}`; notes.push('basic login: put user:password, base64-encoded, in the vault'); }
  else if (generic === 'httpHeaderAuth') { headers.Authorization = secret; notes.push('the header name its login used is not in the file; check that it is Authorization'); }
  else throw new NotMapped(`its ${generic || kind} login has no counterpart in an HTTP step`);
}

function query(n: { parameters: Record<string, unknown> }, cx: TranslateContext): string {
  if (param(n.parameters, 'sendQuery') !== true) return '';
  const pairs = listOf(param(n.parameters, 'queryParameters.parameters')).filter((q) => typeof q.name === 'string' && q.name);
  return pairs.map((q, i) => {
    const v = cx.value(q.value);
    const text = v.kind === 'literal' ? encodeURIComponent(String(v.value ?? '')) : cx.text(q.value, `query[${i}]`);
    return `${encodeURIComponent(String(q.name))}=${text}`;
  }).join('&');
}

function body(n: { parameters: Record<string, unknown> }, cx: TranslateContext, headers: Record<string, string>): unknown {
  if (param(n.parameters, 'sendBody') !== true) return undefined;
  const type = String(param(n.parameters, 'contentType') ?? 'json');
  if (type !== 'json' && type !== 'raw') throw new NotMapped(`it sends a ${type} body, which an import does not convert`);
  if (param(n.parameters, 'specifyBody') === 'json' || type === 'raw') return cx.text(param(n.parameters, 'jsonBody|body') ?? '', 'body');
  const fields = listOf(param(n.parameters, 'bodyParameters.parameters')).filter((f) => typeof f.name === 'string' && f.name);
  headers['Content-Type'] ??= 'application/json';
  return { lang: 'cel', src: `{ ${fields.map((f, i) => `${JSON.stringify(f.name)}: ${cx.cel(f.value, `body[${i}]`)}`).join(', ')} }` };
}

export const HTTP: readonly NodeMapping[] = [{
  sourceType: 'base.httpRequest', erza: 'http.request', requires: ['http.request'], produces: 'one', data: { root: 'state', result: 'body' }, limits: ['OAuth and service logins need the service step'],
  translate: (n, cx) => {
    const notes: string[] = [];
    const method = String(param(n.parameters, 'method|requestMethod') ?? 'GET').toUpperCase();
    if (!METHODS.has(method)) throw new NotMapped(`its ${method} method has no counterpart`);
    const raw = param(n.parameters, 'url');
    const v = cx.value(raw);
    if (v.kind === 'literal') { const why = unsafeAddress(String(v.value ?? '')); if (why) throw new NotMapped(why); }
    else notes.push('its address is worked out when it runs; ERZA checks it then and never reaches this computer or a private network');
    const q = query(n, cx);
    let url = cx.text(raw, 'url');
    if (q) url += (url.includes('?') ? '&' : '?') + q;
    if (url.includes(DROPPED)) notes.push('its address held a secret, which was dropped; put the value in the vault and write it as {{secret.NAME}}');
    const headers: Record<string, string> = {};
    if (param(n.parameters, 'sendHeaders') === true) {
      listOf(param(n.parameters, 'headerParameters.parameters')).forEach((h, i) => {
        const name = String(h.name ?? '');
        if (!HEADER.test(name)) { notes.push(`the header "${name.slice(0, 40)}" is not a plain header name, so it was left out`); return; }
        const value = typeof h.value === 'string' && h.value.includes(DROPPED) ? `{{secret.${importSecretName(name, cx.id)}}}` : cx.text(h.value, `headers[${i}]`);
        if (value.startsWith('{{secret.')) notes.push(`the header ${name} held a secret, which was dropped; put it in the vault`);
        headers[name] = value;
      });
    }
    auth(n, cx, headers, notes);
    const sent = body(n, cx, headers);
    if (param(n.parameters, 'options.response.response.responseFormat') === 'file') throw new NotMapped('it downloads a file, which an import does not convert');
    return {
      node: { type: 'http.request', config: { method, url, ...(Object.keys(headers).length ? { headers } : {}), ...(sent === undefined || method === 'GET' || method === 'HEAD' ? {} : { body: sent }), output: cx.key } },
      ...(notes.length ? { changed: true, notes } : {}),
    };
  },
}];
