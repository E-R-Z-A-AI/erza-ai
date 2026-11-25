import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Persona, Project } from '../../contracts/api.ts';
import type { WorkflowResponse, WorkflowsResponse, WorkflowTeamsResponse } from '../../contracts/workflows.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const persona = async (app: TestApp, name: string) => (await app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, profileId: 'idle', instructions: `## Role\n${name} of the team.` } })).body.persona.id;
const make = (app: TestApp, body: Record<string, unknown>) => app.json<WorkflowResponse & { error?: string }>('/api/workflows/from-team', { method: 'POST', body });

describe('the team builder over HTTP', () => {
  it('makes an ordinary draft workflow for each pattern, lists it as a team, and refuses what cannot work', async () => {
    const app = makeApp({}, [scriptedProvider('idle', async () => {})]);
    try {
      const [a, b, c] = [await persona(app, 'Writer'), await persona(app, 'Reviewer'), await persona(app, 'Tester')];
      const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Teamed' } })).body.project;

      const pipeline = await make(app, { name: 'Ship notes', pattern: 'pipeline', personaIds: [a, b, c] });
      expect(pipeline.status).toBe(201);
      expect(pipeline.body.issues.filter((i) => i.level === 'error')).toEqual([]);
      expect(pipeline.body.workflow).toMatchObject({ name: 'Ship notes', scope: { kind: 'personal' }, publishedVersionId: null });
      const loop = await make(app, { name: 'Check loop', pattern: 'review-loop', personaIds: [a, b], rounds: 2, projectId: project.id });
      expect(loop.body.issues.filter((i) => i.level === 'error')).toEqual([]);
      expect((loop.body.draft.definition as { settings: unknown }).settings).toEqual({ team: 'review-loop', projectId: project.id });
      const manager = await make(app, { name: 'Run by Writer', pattern: 'manager', personaIds: [a, b, c] });
      expect(manager.body.issues.filter((i) => i.level === 'error')).toEqual([]);

      const teams = (await app.json<WorkflowTeamsResponse>('/api/workflow-teams')).body;
      expect(teams.teams.map((t) => [t.name, t.pattern, t.personaIds.length]).sort()).toEqual([['Check loop', 'review-loop', 2], ['Run by Writer', 'manager', 3], ['Ship notes', 'pipeline', 3]]);
      expect(teams.limits).toEqual({ members: 8, rounds: 3, turns: 8 });

      await app.json('/api/workflows', { method: 'POST', body: { name: 'Plain' } });
      const listed = (await app.json<WorkflowsResponse>('/api/workflows')).body.workflows;
      expect(listed).toHaveLength(4);
      expect(listed.filter((w) => w.team).map((w) => w.team).sort()).toEqual(['manager', 'pipeline', 'review-loop']);
      expect((await app.json<WorkflowTeamsResponse>('/api/workflow-teams')).body.teams).toHaveLength(3);

      expect((await make(app, { name: 'x', pattern: 'pipeline', personaIds: [a] })).status).toBe(400);
      expect((await make(app, { name: 'x', pattern: 'review-loop', personaIds: [a, b, c] })).status).toBe(400);
      expect((await make(app, { name: 'x', pattern: 'pipeline', personaIds: [a, a] })).status).toBe(400);
      expect((await make(app, { name: 'x', pattern: 'pipeline', personaIds: [a, 'gone'] })).status).toBe(404);
      expect((await make(app, { name: 'x', pattern: 'pipeline', personaIds: [a, b], projectId: 'gone' })).status).toBe(404);
      expect((await make(app, { name: '', pattern: 'pipeline', personaIds: [a, b] })).status).toBe(400);
      expect((await make(app, { name: 'x', pattern: 'swarm', personaIds: [a, b] })).status).toBe(400);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('holds a loop under the round ceiling at publish and in from-team, with no literal ceiling left', async () => {
    const app = makeApp({ ACC_WORKFLOW_TEAM_ROUNDS_MAX: '4' }, [scriptedProvider('idle', async () => {})]);
    try {
      const [a, b] = [await persona(app, 'Doer'), await persona(app, 'Reviewer')];
      expect((await make(app, { name: 'x', pattern: 'review-loop', personaIds: [a, b], rounds: 5 })).status).toBe(400);
      const made = await make(app, { name: 'Loop', pattern: 'review-loop', personaIds: [a, b], rounds: 4 });
      expect(made.status).toBe(201);
      expect(made.body.issues.filter((i) => i.level === 'error')).toEqual([]);
      const def = made.body.draft.definition as { nodes: { type: string; config: { max?: number } }[] };
      for (const n of def.nodes) if (n.config.max) n.config.max = 5;
      const saved = await app.json<WorkflowResponse>(`/api/workflows/${made.body.workflow.id}/draft`, { method: 'PUT', body: { revision: made.body.draft.revision, definition: def, layout: made.body.draft.layout } });
      expect(saved.body.issues.some((i) => i.level === 'error' && /at most 4 times/.test(i.message))).toBe(true);
      expect((await app.json(`/api/workflows/${made.body.workflow.id}/publish`, { method: 'POST' })).status).toBeGreaterThanOrEqual(400);
    } finally { await app.services.databases.close(); }
    const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../server/src/features/workflows/team-routes.ts'), 'utf8');
    expect(source).not.toMatch(/\b100\b|\.max\(\d/);
  }, 120_000);
});
