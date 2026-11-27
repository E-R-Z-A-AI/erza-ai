import { afterAll, describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

describe("a project's choice to keep the runtime's own MCP servers", () => {
  it('is off by default, reaches the turn only when switched on, and the session records it honestly', async () => {
    const seen: TurnContext[] = [];
    const limited = scriptedProvider('limited', async (ctx) => { seen.push(ctx); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true, mcpOnlyProject: true } });
    const data = tempDir('rmcp');
    dirs.push(data);
    const app = makeApp({}, [limited], data);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Research' } })).body.project;
    const start = async () => {
      const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'limited', prompt: 'go' } })).body.session.id;
      return waitFor(async () => { const s = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session; return s.status === 'completed' && s; });
    };

    expect(project.keepRuntimeMcp).toBeUndefined();
    const off = await start();
    expect(seen[0].keepRuntimeMcp).toBeUndefined();
    expect(off.capabilities?.runtimeMcp).toBe(false);

    expect((await app.json(`/api/projects/${project.id}`, { method: 'PATCH', body: { confirmDangerous: true, keepRuntimeMcp: 'yes' } })).status).toBe(400);
    expect((await app.json<{ project: Project }>(`/api/projects/${project.id}`, { method: 'PATCH', body: { confirmDangerous: true, keepRuntimeMcp: true } })).body.project.keepRuntimeMcp).toBe(true);
    const on = await start();
    expect(seen[1].keepRuntimeMcp).toBe(true);
    expect(on.capabilities?.runtimeMcp).toBe(true);
  });
});
