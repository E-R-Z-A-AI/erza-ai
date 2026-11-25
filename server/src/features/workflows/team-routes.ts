import { Hono } from 'hono';
import { z } from 'zod';
import { TEAM_PATTERNS, type WorkflowResponse, type WorkflowTeamsResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { LocalIdentity, PERSONAL_SCOPE } from '../access/index.ts';
import type { WorkflowStore } from './store.ts';
import { teamDefinition, type TeamMember } from './templates/team.ts';

export interface TeamRouteDeps {
  store: WorkflowStore;
  personas: { get(id: string): { id: string; name: string; instructions: string } | undefined };
  projectExists: (id: string) => boolean;
  limits: { members: number; rounds: number; turns: number; roundsMax: number; nameChars: number };
}

export function workflowTeamRoutes({ store, personas, projectExists, limits }: TeamRouteDeps): Hono {
  const app = new Hono();
  const body = z.strictObject({
    name: z.string().trim().min(1).max(limits.nameChars),
    pattern: z.enum(TEAM_PATTERNS),
    personaIds: z.array(z.string().min(1)).min(2).max(limits.members),
    rounds: z.int().min(1).max(limits.roundsMax).optional(),
    projectId: z.string().min(1).optional(),
  });

  app.get('/api/workflow-teams', async (c) => c.json({ teams: await store.teams(), limits: { members: limits.members, rounds: limits.rounds, turns: limits.turns } } satisfies WorkflowTeamsResponse));

  app.post('/api/workflows/from-team', async (c) => {
    const parsed = body.safeParse(await readBody(c));
    if (!parsed.success) throw new HttpError(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    const { name, pattern, personaIds, rounds, projectId } = parsed.data;
    if ((pattern === 'review-loop' || pattern === 'escalation') && personaIds.length !== 2) throw new HttpError(`personaIds: ${pattern === 'review-loop' ? 'a review loop is a doer and a reviewer' : 'an escalation is a worker and a decider'}, two personas.`);
    if (new Set(personaIds).size !== personaIds.length) throw new HttpError('personaIds: each persona once.');
    if (projectId && !projectExists(projectId)) throw new HttpError('projectId: no such project.', 404);
    const members: TeamMember[] = personaIds.map((id) => {
      const p = personas.get(id);
      if (!p) throw new HttpError(`personaIds: no persona ${id}.`, 404);
      return { id: p.id, name: p.name, instructions: p.instructions };
    });
    const definition = teamDefinition({ pattern, members, rounds: rounds ?? (pattern === 'manager' ? limits.turns : limits.rounds), projectId });
    const a = new LocalIdentity().resolve(c);
    const made = await store.createFrom(name, PERSONAL_SCOPE, a ? `${a.kind}:${a.id}` : 'unknown', definition);
    return c.json({ ...made, issues: store.validate(made.draft.definition) } satisfies WorkflowResponse, 201);
  });

  return app;
}
