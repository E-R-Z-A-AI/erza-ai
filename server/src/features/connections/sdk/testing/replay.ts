import fs from 'node:fs';
import path from 'node:path';

export interface Fixture {
  source: 'live' | 'docs';
  request: { method: string; path: string; query?: Record<string, string> };
  response: { status: number; headers?: Record<string, string>; body: unknown };
}

const keyOf = (method: string, p: string, query: Record<string, string>) => `${method.toUpperCase()} ${p}?${Object.keys(query).sort().map((k) => `${k}=${query[k]}`).join('&')}`;

export function readFixtures(dir: string): Map<string, Fixture> {
  const out = new Map<string, Fixture>();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort() : []) {
    const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Fixture;
    out.set(keyOf(fx.request.method, fx.request.path, fx.request.query ?? {}), fx);
  }
  return out;
}

// Answers only recorded requests; anything else throws, so a connector test can never reach the live network.
export function replayFetch(dir: string, seen: { url: string; init?: RequestInit }[] = []): typeof fetch {
  const recorded = readFixtures(dir);
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    seen.push({ url: url.href, ...(init ? { init } : {}) });
    const fx = recorded.get(keyOf(init?.method ?? 'GET', url.pathname, Object.fromEntries(url.searchParams)));
    if (!fx) throw new Error(`No recorded fixture for ${init?.method ?? 'GET'} ${url.pathname}${url.search}.`);
    const body = typeof fx.response.body === 'string' ? fx.response.body : JSON.stringify(fx.response.body);
    return new Response(fx.response.status === 204 ? null : body, { status: fx.response.status, headers: { 'content-type': 'application/json', ...fx.response.headers } });
  };
}
