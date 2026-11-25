import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { suggestPlan } from '../../server/src/features/routing/suggest.ts';
import { parsePlanSpec, planProblem } from '../../server/src/features/plans/spec.ts';

const fence = (o: unknown) => `Here is the plan.\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;
const good = { goal: 'Add a flag', steps: [{ title: 'Edit config', files: ['src/a.ts'], check: 'typecheck' }], checks: ['npm test'] };

describe('plan spec parsing', () => {
  it('reads the last fenced json block', () => {
    const parsed = parsePlanSpec(`${fence({ goal: 'old' })}\n${fence(good)}`);
    expect('spec' in parsed && parsed.spec.goal).toBe('Add a flag');
  });
  it.each([
    ['no block', 'just text', /no fenced json/],
    ['bad json', '```json\n{oops\n```', /not valid JSON/],
    ['no goal', fence({ ...good, goal: '' }), /goal/],
    ['no steps', fence({ ...good, steps: [] }), /at least one step/],
    ['files not a list', fence({ ...good, steps: [{ title: 't', files: 'a.ts', check: 'c' }] }), /files/],
    ['no check', fence({ ...good, steps: [{ title: 't', files: [], check: '' }] }), /check/],
    ['checks not texts', fence({ ...good, checks: [1] }), /checks/],
  ])('refuses %s', (_name, answer, reason) => {
    const parsed = parsePlanSpec(answer);
    expect('error' in parsed && parsed.error).toMatch(reason);
  });
});

describe('plan validation', () => {
  const root = path.resolve('project');
  const limits = { root, maxSteps: 2, protects: (f: string) => f.endsWith('.env') };
  const spec = (files: string[], steps = 1) => ({ goal: 'g', checks: [], steps: Array.from({ length: steps }, () => ({ title: 't', files, check: 'c' })) });

  it('accepts files inside the project', () => expect(planProblem(spec(['src/a.ts']), limits)).toBeNull());
  it('refuses a path that escapes the root', () => {
    expect(planProblem(spec(['../x.ts']), limits)).toMatch(/outside the project/);
    expect(planProblem(spec([path.resolve('elsewhere', 'x.ts')]), limits)).toMatch(/outside the project/);
  });
  it('refuses a protected path', () => expect(planProblem(spec(['.env']), limits)).toMatch(/protected/));
  it('refuses too many steps', () => expect(planProblem(spec([], 3), limits)).toMatch(/limit is 2/));
});

describe('plan suggestion', () => {
  const file = (n: string) => ({ type: 'file' as const, name: n, reason: '' });
  it('is off when the flag is off', () => expect(suggestPlan(false, 'plan', [{ flag: 'deletion', word: 'drop' }], [], 5)).toBeNull());
  it('is for plan or change work only', () => expect(suggestPlan(true, 'question', [{ flag: 'deletion', word: 'drop' }], [], 5)).toBeNull());
  it('follows a risk flag', () => expect(suggestPlan(true, 'change', [{ flag: 'deletion', word: 'drop' }], [], 5)?.reason).toMatch(/drop/));
  it('follows many pointed files', () => {
    expect(suggestPlan(true, 'change', [], [file('a'), file('b')], 2)?.reason).toMatch(/2 files/);
    expect(suggestPlan(true, 'change', [], [file('a')], 2)).toBeNull();
  });
});
