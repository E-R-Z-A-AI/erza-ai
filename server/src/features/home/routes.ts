import fs from 'node:fs';
import { Hono } from 'hono';
import { isActiveSession, type HomeAttention, type HomeExtrasResponse, type HomeProject, type HomeResponse } from '../../../../contracts/api.ts';
import type { ReportSource } from '../harness/index.ts';
import type { McpConnections } from '../mcp/index.ts';
import { attention, projectSummary, type OverviewDeps } from '../overview/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { SkillLibrary } from '../skills/index.ts';
import { homeUsage } from './usage.ts';
import type { Workspaces } from '../workspace/index.ts';

export interface HomeDeps extends OverviewDeps {
  workspaces: Workspaces;
  registry: ProjectRegistry;
  reports: ReportSource;
  library: SkillLibrary;
  connections: McpConnections;
  scheduleAttention?: () => HomeAttention[];
  counted?: (item: { sample?: true }) => boolean;
}

const SEVERITY = { error: 0, warning: 1, info: 2 } as const;

// One page of what is going on across the workspace. Reads what the features already know; starts nothing.
export function homeRoutes(deps: HomeDeps): Hono {
  const { config, workspaces, registry, sessions, reports, library, connections } = deps;
  const app = new Hono();

  app.get('/api/home', async (c) => {
    const limit = config.homeListLimit;
    const all = sessions.list();
    const lastActivity = new Map<string, string>();
    for (const s of all) if ((lastActivity.get(s.projectId) ?? '') < s.updatedAt) lastActivity.set(s.projectId, s.updatedAt);
    const ranked = registry.projects()
      .map((p) => ({ p, at: lastActivity.get(p.id) ?? null }))
      .sort((a, b) => (b.at ?? b.p.addedAt).localeCompare(a.at ?? a.p.addedAt));
    const shown = ranked.slice(0, limit);

    const projects = await Promise.all(shown.map(async ({ p, at }): Promise<HomeProject> => {
      const exists = fs.existsSync(p.path);
      return { project: { ...p, exists, ...(await projectSummary(deps, p, exists)) }, openItems: p.items.filter((i) => !i.done).length, lastActivity: at };
    }));

    const needs: HomeAttention[] = ranked.flatMap(({ p }) => attention(reports.report(p.id).report).map((a) => ({ projectId: p.id, projectName: p.name, ...a })));
    for (const s of all) {
      if (s.pendingApprovals > 0) needs.push({ projectId: s.projectId, projectName: s.projectName, severity: 'warning', area: 'approval', text: `A session is waiting for your decision: ${s.title}` });
    }
    needs.push(...(deps.scheduleAttention?.() ?? []));
    needs.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);

    const skills = library.search({ limit: 1 });

    return c.json({
      workspace: workspaces.current(),
      projects,
      sessions: { active: all.filter((s) => isActiveSession(s.status)), recent: all.filter((s) => !isActiveSession(s.status)).slice(0, limit) },
      attention: needs.slice(0, limit * 2),
      skills: { total: skills.scopes.reduce((n, f) => n + f.count, 0), scopes: skills.scopes },
      usage: homeUsage(all.filter((s) => deps.counted?.(s) ?? true).flatMap((s) => sessions.get(s.id) ?? []), config.homeUsageDays),
      remote: { hosts: config.remoteHosts, full: config.remoteFull },
    } satisfies HomeResponse);
  });

  app.get('/api/home/extras', async (c) => {
    const mcp = (await connections.list()).connections.filter((m) => !m.builtin);
    const count = (state: string) => mcp.filter((m) => m.health.state === state).length;
    return c.json({ mcp: { total: mcp.length, connected: count('connected'), failed: count('failed') + count('needs-auth'), untested: count('untested') } } satisfies HomeExtrasResponse);
  });

  return app;
}
