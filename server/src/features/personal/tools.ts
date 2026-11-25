import { Hono } from 'hono';
import type { AgentConversationsResponse, EverythingResponse, AgentProjectSearchResponse, AgentProjectsResponse, KnowledgeSearchResponse, PersonalHandoff, SessionSummary } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { clip } from '../../shared/text.ts';
import { DAY_MS } from '../../shared/time.ts';
import { reachOf, type ProjectRecord, type ProjectRegistry } from '../projects/index.ts';
import type { PersonalHandoffs } from './handoffs.ts';
import { projectFacts, type PersonalSources } from './overview.ts';

export interface PersonalToolDeps {
  config: Config;
  audit: Audit;
  registry: ProjectRegistry;
  sources: PersonalSources;
  handoffs: PersonalHandoffs;
  ask: (project: ProjectRecord, query: string, limit: number) => Promise<KnowledgeSearchResponse>;
  everything: (projects: ProjectRecord[], query: string) => Promise<EverythingResponse>;
  // Builds the cards the project list shows.
  warm: () => Promise<void>;
}

const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase().trim();

function count(raw: unknown, fallback: number, max: number, what: string): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(`${what} must be a positive whole number.`);
  return Math.min(n, max);
}

function text(raw: unknown, what: string, max: number): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw new HttpError(`${what} is required.`);
  if (value.length > max) throw new HttpError(`${what} is longer than ${max} characters.`);
  return value;
}

export type PersonalTool = 'projects' | 'conversations' | 'knowledge-search' | 'everything' | 'handoff';
export type PersonalToolCall = (tool: PersonalTool, spaceId: string, b: Record<string, unknown>) => Promise<unknown>;

// What ERZA's built-in MCP server calls for a session in the personal space, and for no other session.
// Read-only but for the hand-off, which only records a proposal; counts go to the Activity log, never what was read.
export function personalTools({ config, audit, registry, sources, handoffs, ask, everything, warm }: PersonalToolDeps): PersonalToolCall {
  const space = (id: string) => {
    const p = registry.known(id);
    if (reachOf(p, () => registry.projects(), (id) => sources.withheld(id) === 'excluded').own !== null) throw new HttpError('Only a conversation in the personal space can look across projects.', 403);
    return p;
  };
  const note = (action: string, projectId: string, detail: string, outcome = 'read') => audit({ actor: 'agent', area: 'personal', action, projectId, detail, outcome });
  // A project named by its id or its name; one the person excluded from memory is out of reach here.
  const target = (raw: unknown): ProjectRecord => {
    const asked = typeof raw === 'string' ? fold(raw) : '';
    if (!asked) throw new HttpError('project must be a project id or name from list_projects.');
    const found = registry.projects().find((p) => p.id === asked) ?? registry.projects().find((p) => fold(p.name) === asked);
    if (!found) throw new HttpError(`No project "${String(raw)}". Use an id or name from list_projects.`, 404);
    if (sources.withheld(found.id) === 'excluded') throw new HttpError('The person excluded that project from memory, so it is out of reach here.', 403);
    return found;
  };

  const tools: Record<PersonalTool, (id: string, b: Record<string, unknown>) => Promise<unknown>> = {
    projects: async (id) => {
      const p = space(id);
      await warm();
      const { projects, excluded } = projectFacts(sources, config);
      note('projects listed', p.id, `${projects.length} projects${excluded ? `, ${excluded} excluded` : ''}`);
      return { projects, excluded, paused: sources.withheld(p.id) === 'paused' } satisfies AgentProjectsResponse;
    },

    conversations: async (id, b) => {
      const p = space(id);
      const days = count(b.days, config.personalRecentDays, Number.MAX_SAFE_INTEGER, 'days');
      const limit = count(b.limit, config.personalRecentLimit, config.personalRecentLimit, 'limit');
      const since = new Date(Math.max(0, Date.now() - days * DAY_MS)).toISOString();
      const names = new Map(registry.list().map((r) => [r.id, r.name]));
      const all = sources.sessions().filter((s) => names.has(s.projectId) && s.updatedAt >= since);
      const shared = all.filter((s) => !sources.withheld(s.projectId));
      const conversations = shared.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).slice(0, limit).map((s: SessionSummary) => ({
        sessionId: s.id, title: s.title, projectName: names.get(s.projectId) ?? s.projectName, status: s.status, updatedAt: s.updatedAt,
        outcome: clip((s.failure ?? s.lastResult?.text ?? '').replace(/\s+/g, ' ').trim(), config.sessionSearchLineChars),
      }));
      note('recent conversations read', p.id, `${conversations.length} of ${shared.length} conversations in ${days} days, ${all.length - shared.length} withheld`);
      return { conversations, excluded: all.length - shared.length, paused: sources.withheld(p.id) === 'paused' } satisfies AgentConversationsResponse;
    },

    'knowledge-search': async (id, b) => {
      const p = space(id);
      const into = target(b.project);
      const query = text(b.query, 'query', config.projectFieldChars);
      const limit = count(b.limit, config.knowledgeSearchLimit, config.knowledgeSearchLimit, 'limit');
      const found = await ask(into, query, limit);
      note('project searched', into.id, `${found.hits.length} of ${found.total} passages, from the personal space ${p.id}`);
      return { ...found, projectName: into.name } satisfies AgentProjectSearchResponse;
    },

    everything: async (id, b) => {
      const p = space(id);
      const query = text(b.query, 'query', config.projectFieldChars);
      const found = await everything(registry.projects().filter((r) => sources.withheld(r.id) !== 'excluded'), query);
      note('everything searched', p.id, `${found.hits.length} passages in ${found.projects.filter((r) => r.hits).length} of ${found.projects.length} projects`);
      return found satisfies EverythingResponse;
    },

    handoff: async (id, b) => {
      const p = space(id);
      const into = target(b.project);
      const title = text(b.title, 'title', config.projectNameChars);
      const request = text(b.request, 'request', config.promptLimitChars);
      if (request.startsWith('/')) throw new HttpError('A hand-off is a request in words, not a slash command.');
      // shortcut: the tool server is not told its session, so the newest running personal conversation is taken as the
      // one asking; pass the session id in the tool server's environment if two personal conversations often run at once.
      const from = sources.sessions().filter((s) => s.projectId === p.id).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).find((s) => s.status === 'running') ?? null;
      const handoff: PersonalHandoff = handoffs.add({ sessionId: from?.id ?? '', sessionTitle: from?.title ?? '', projectId: into.id, projectName: into.name, title, request });
      note('hand-off proposed', into.id, `${request.length} characters, waiting for the person`, 'proposed');
      return handoff;
    },
  };
  return (tool, spaceId, b) => tools[tool](spaceId, b);
}

export function personalToolRoutes(call: PersonalToolCall): Hono {
  const app = new Hono();
  for (const tool of ['projects', 'conversations', 'knowledge-search', 'everything', 'handoff'] as const) {
    app.post(`/api/projects/:id/tools/personal/${tool}`, async (c) => c.json(await call(tool, c.req.param('id'), await readBody(c)) as object, tool === 'handoff' ? 201 : 200));
  }
  return app;
}
