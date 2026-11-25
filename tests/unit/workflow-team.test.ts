import { describe, expect, it } from 'vitest';
import { roleLine } from '../../contracts/personas.ts';
import { TEAM_PATTERNS } from '../../contracts/workflows.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { teamDefinition, type TeamMember } from '../../server/src/features/workflows/templates/team.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const lang = celLanguage(2_000);
const member = (id: string, name: string, instructions = ''): TeamMember => ({ id, name, instructions });
const trio = [member('a', 'Builder', '## Role\nYou build the change.'), member('b', 'Reviewer'), member('c', 'Tester')];
const errors = (def: unknown) => validateWorkflow(def, lang).issues.filter((i) => i.level === 'error').map((i) => i.message);

describe('team workflows', () => {
  it.each([
    ['pipeline', 3], ['pipeline', 2], ['review-loop', 2], ['manager', 3], ['manager', 2], ['escalation', 2],
  ] as const)('a %s of %i personas passes the workflow validator', (pattern, count) => {
    const def = teamDefinition({ pattern, members: trio.slice(0, count), rounds: 3 });
    expect(errors(def)).toEqual([]);
    expect(def.settings?.team).toBe(pattern);
  });

  it('covers every pattern the contract names', () => {
    for (const pattern of TEAM_PATTERNS) expect(teamDefinition({ pattern, members: trio.slice(0, 2), rounds: 2 }).settings?.team).toBe(pattern);
  });

  it('a pipeline runs the personas in order, each reading the one before', () => {
    const def = teamDefinition({ pattern: 'pipeline', members: trio, rounds: 3 });
    expect(def.nodes.filter((n) => n.type === 'agent.persona').map((n) => (n.config as { personaId: string }).personaId)).toEqual(['a', 'b', 'c']);
    expect((def.nodes[2].config as { receives: string[] }).receives).toEqual(['step1']);
  });

  it.each(['pipeline', 'manager', 'escalation'] as const)('a %s hands work by receives, routes by exits, and holds no contains condition', (pattern) => {
    const def = teamDefinition({ pattern, members: pattern === 'escalation' ? trio.slice(0, 2) : trio, rounds: 3 });
    const steps = def.nodes.filter((n) => n.type === 'agent.persona').map((n) => n.config as { receives?: string[]; cases?: unknown[]; prompt: string });
    expect(steps.every((c) => Array.isArray(c.receives) || c.cases)).toBe(true);
    expect(JSON.stringify(def)).not.toMatch(/contains\(|flow\.router|\{\{\s*state\./);
    if (pattern !== 'pipeline') expect(steps.some((c) => c.cases)).toBe(true);
  });

  it('a review loop is bounded by the rounds given, leaves on the reviewer exit approved and asks a person when the rounds run out; the manager is bounded by its turns', () => {
    const def = teamDefinition({ pattern: 'review-loop', members: trio.slice(0, 2), rounds: 4 });
    expect(def.nodes.find((n) => n.type === 'flow.loop')!.config).toEqual({ max: 4 });
    expect(def.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'reviewer', fromPort: 'approved', to: 'end' }), expect.objectContaining({ from: 'rounds', fromPort: 'done', to: 'accept' })]));
    const turns = teamDefinition({ pattern: 'manager', members: trio, rounds: 5 }).nodes.find((n) => n.type === 'flow.loop')!;
    expect(turns.config).toEqual({ max: 5 });
  });

  it('the project and the manager roster carry through', () => {
    const def = teamDefinition({ pattern: 'manager', members: trio, rounds: 3, projectId: 'p1' });
    expect(def.settings).toEqual({ team: 'manager', projectId: 'p1' });
    expect(JSON.stringify(def)).toContain('"name":"worker1","description":"Reviewer"');
  });
});

describe('a persona role line', () => {
  it('takes the line under ## Role, else the first prose line, shortened', () => {
    expect(roleLine('## Role\nYou review work.\n\n## Never\n- x')).toBe('You review work.');
    expect(roleLine('# Reviewer\n\n**Checks** the diff.')).toBe('Checks the diff.');
    expect(roleLine('')).toBe('');
    expect(roleLine('x'.repeat(300), 20)).toHaveLength(20);
  });

  it('the dispatch template lets each worker change the project by default, written into the definition so the manifest shows it', () => {
    const def = teamDefinition({ pattern: 'dispatch', members: trio, rounds: 1 });
    const lead = def.nodes.find((n) => n.type === 'agent.dispatch')!;
    expect((lead.config as { members: unknown[] }).members).toEqual([{ personaId: 'b', writes: ['**'] }, { personaId: 'c', writes: ['**'] }]);
    expect(errors(def)).toEqual([]);
  });
});
