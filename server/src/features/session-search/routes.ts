import { Hono } from 'hono';
import { SESSION_SPEAKERS, type AgentSessionSearchResponse, type SessionIndexState, type SessionSearchResponse, type SessionSpeaker } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { reachOf, type ProjectRegistry } from '../projects/index.ts';
import { agentPassages, agentWindow } from './agent.ts';
import type { SessionSearch } from './service.ts';

export interface SessionSearchDeps {
  config: Config;
  search: SessionSearch;
  registry: ProjectRegistry;
  // The memory rule: a project excluded from memory, or memory paused, shares no past conversation with an agent.
  withheld: (projectId: string) => 'paused' | 'excluded' | null;
  audit: Audit;
}

const limitOf = (raw: unknown, max: number) => {
  if (raw === undefined || raw === '') return max;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new HttpError('limit must be a positive whole number.');
  return Math.min(n, max);
};

export function sessionSearchRoutes({ config, search, registry, withheld, audit }: SessionSearchDeps): Hono {
  const app = new Hono();

  // The person's own conversations, every project's, as the sessions list shows them.
  app.get('/api/session-search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (!q) throw new HttpError('Type something to search for.');
    const who = c.req.query('who') || null;
    if (who !== null && !SESSION_SPEAKERS.includes(who as SessionSpeaker)) throw new HttpError(`who must be ${SESSION_SPEAKERS.join(' or ')}.`);
    const projectId = c.req.query('projectId') || null;
    const { hits, total, indexing } = await search.find(q, { projects: projectId ? [projectId] : null, who: who as SessionSpeaker | null }, limitOf(c.req.query('limit'), config.sessionSearchLimit));
    return c.json({ query: q, hits: hits.map(({ row: _row, ...hit }) => hit), total, indexing } satisfies SessionSearchResponse);
  });

  app.get('/api/session-search/index', (c) => c.json(search.state() satisfies SessionIndexState));

  app.post('/api/session-search/reindex', async (c) => {
    const state = await search.rebuild();
    audit({ actor: 'person', area: 'sessions', action: 'conversation index rebuilt', detail: `${state.conversations} conversations, ${state.messages} messages`, outcome: 'rebuilt' });
    return c.json(state satisfies SessionIndexState);
  });

  // Read-only, for ERZA's MCP server. Counts go to the Activity log; the query and what was found never do.
  app.post('/api/projects/:id/tools/session-search', async (c) => {
    const p = registry.known(c.req.param('id'));
    const b = await readBody(c);
    const query = typeof b.query === 'string' ? b.query.trim() : '';
    const sessionId = typeof b.sessionId === 'string' ? b.sessionId.trim() : '';
    if (!query === !sessionId) throw new HttpError('Give either query (words to look for) or sessionId (a conversation to read).');
    if (b.seq !== undefined && (!Number.isInteger(b.seq) || (b.seq as number) < 0)) throw new HttpError('seq must be a message position from an earlier result.');
    if (b.allProjects !== undefined && typeof b.allProjects !== 'boolean') throw new HttpError('allProjects must be true or false.');
    const limit = limitOf(b.limit, config.sessionSearchAgentLimit);
    // The personal space always looks across projects; a project's session stays in its own project (owner decision G4).
    const reach = reachOf(p, () => registry.projects(), (id) => withheld(id) !== null);
    const above = reach.own === null;
    if (b.allProjects && !above) {
      audit({ actor: 'agent', area: 'access', action: 'denied session search across projects', projectId: p.id, detail: 'allProjects is allowed only from the personal space', outcome: 'denied' });
      throw new HttpError('Searching across projects is allowed only from the personal space. Open the personal space to search every project.', 403);
    }
    const scope = above ? 'all' : 'project';
    const empty: AgentSessionSearchResponse = { withheld: withheld(p.id), scope, passages: [], total: 0, window: null, truncated: false };
    const note = (action: string, detail: string, outcome: string) => audit({ actor: 'agent', area: 'sessions', action, projectId: p.id, detail: `${detail}; scope ${scope}`, outcome });
    if (empty.withheld) { note(sessionId ? 'past conversation read' : 'past conversations searched', `memory ${empty.withheld}, nothing shared`, 'withheld'); return c.json(empty); }
    const projects = scope === 'all' ? [...(above ? [p.id] : []), ...reach.projects] : [p.id];
    if (sessionId) {
      const { window, truncated } = await agentWindow(search, config, sessionId, b.seq as number | undefined, projects);
      note('past conversation read', `${window.lines.length} of ${window.messages} messages`, 'read');
      return c.json({ ...empty, window, truncated } satisfies AgentSessionSearchResponse);
    }
    const { passages, total } = await agentPassages(search, config, query, projects, limit);
    note('past conversations searched', `${passages.length} of ${total} passages from ${new Set(passages.map((x) => x.sessionId)).size} conversations`, 'read');
    return c.json({ ...empty, passages, total } satisfies AgentSessionSearchResponse);
  });

  return app;
}
