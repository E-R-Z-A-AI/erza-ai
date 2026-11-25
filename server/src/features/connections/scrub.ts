import type { ServiceDefinition } from './definition.ts';
import type { Credentials } from './store.ts';

// A Trello-style login sent in the query string makes the username a credential too.
export const secretsOf = (c: Credentials, def?: ServiceDefinition): string[] => [def?.auth.kind === 'basic' && def.auth.query ? c.username : undefined, c.access, c.refresh, c.key, c.token, c.password, c.signingSecret, c.username && c.password ? Buffer.from(`${c.username}:${c.password}`).toString('base64') : undefined].filter((v): v is string => Boolean(v));

export class Scrub {
  private readonly forms: string[];
  constructor(secrets: string[]) { this.forms = secrets.filter((s) => s.length >= 4).flatMap((s) => [...new Set([s, encodeURIComponent(s), Buffer.from(s).toString('base64')])]); }
  text(t: string): string { let out = t; for (const f of this.forms) out = out.split(f).join('[hidden]'); return out; }
  deep<T>(v: T): T {
    if (typeof v === 'string') return this.text(v) as T;
    if (Array.isArray(v)) return v.map((x) => this.deep(x)) as T;
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.deep(x)])) as T;
    return v;
  }
}
