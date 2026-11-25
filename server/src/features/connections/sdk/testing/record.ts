import { redactSecrets } from '../../../../shared/redact.ts';
import { Scrub } from '../../scrub.ts';
import type { Fixture } from './replay.ts';

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const CREDENTIAL_PARAM = /(key|token|secret|password|signature|auth)/i;

// A live answer turned into a fixture: the connection's secrets, token-shaped values and mail addresses are replaced, in the path too (a key some services carry there), credential query keys dropped, and only the named headers kept.
export function toFixture(a: { url: string; method: string; status: number; headers: (name: string) => string | undefined; body: unknown; secrets: string[]; keepHeaders: string[] }): Fixture & { action?: string } {
  const scrub = new Scrub(a.secrets);
  const clean = (v: unknown): unknown => {
    if (typeof v === 'string') return redactSecrets(scrub.text(v)).text.replace(EMAIL, 'person@example.com');
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, CREDENTIAL_PARAM.test(k) && typeof x === 'string' ? '[hidden]' : clean(x)]));
    return v;
  };
  const u = new URL(a.url);
  const query = Object.fromEntries([...u.searchParams].filter(([k]) => !CREDENTIAL_PARAM.test(k)).map(([k, v]) => [k, String(clean(v))]));
  const headers = Object.fromEntries(['content-type', ...a.keepHeaders].flatMap((h) => { const v = a.headers(h); return v === undefined ? [] : [[h, String(clean(v))]]; }));
  return { source: 'live', request: { method: a.method.toUpperCase(), path: String(clean(u.pathname)), ...(Object.keys(query).length ? { query } : {}) }, response: { status: a.status, headers, body: clean(a.body) } };
}
