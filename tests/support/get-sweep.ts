import { routeAccess } from '../../server/src/route-access.ts';
import type { ServerProcess } from './server-process.ts';

// Every read route that needs no id: the screens a person opens, all of which read a store.
export const READ_ROUTES = Object.keys(routeAccess)
  .filter((k) => k.startsWith('GET /api/') && !k.includes(':') && !k.includes('*') && k !== 'GET /api/events')
  .map((k) => k.slice(4));

export async function failingReads(s: ServerProcess): Promise<string[]> {
  const bad: string[] = [];
  for (const route of READ_ROUTES) {
    try {
      const r = await s.api(route);
      if (r.status >= 500) bad.push(`${r.status} ${route} ${JSON.stringify(r.body).slice(0, 160)}`);
    } catch (e) { bad.push(`${route} ${(e as Error).message}`); }
  }
  return bad;
}
