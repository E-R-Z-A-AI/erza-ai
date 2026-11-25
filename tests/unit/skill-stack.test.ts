import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { recommendSkills, routerTuning, SkillLibrary } from '../../server/src/features/skills/index.ts';
import { projectStack, skillStack, skillText, SkillStacks } from '../../server/src/features/skills/stack.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';

const files = (...paths: string[]) => paths.map((p) => ({ path: p, type: path.extname(p).slice(1).toLowerCase() || 'file' }));
const stack = (...paths: string[]) => [...projectStack(files(...paths), 3)].sort();

describe('what a project is made of', () => {
  it('reads manifests at any depth and enough source files without one', () => {
    expect(stack('Billing.sln', 'src/Billing.Api/Billing.Api.csproj', 'src/Billing.Api/Program.cs', 'README.md')).toEqual(['dotnet']);
    expect(stack('package.json', 'web/src/App.tsx', 'tsconfig.json')).toEqual(['js']);
    expect(stack('pyproject.toml', 'app/main.py')).toEqual(['python']);
    expect(stack('tools/a.py', 'tools/b.py', 'tools/c.py')).toEqual(['python']);
    expect(stack('scripts/one.py', 'scripts/two.py')).toEqual([]);
  });

  it('sees every stack of a mixed repository', () => {
    expect(stack('App.sln', 'api/Api.csproj', 'web/package.json', 'mobile/pubspec.yaml')).toEqual(['dart', 'dotnet', 'js']);
  });

  it('leaves a project with no code empty', () => {
    expect(stack('plan.md', 'interviews.txt', 'budget.xlsx', 'brief.docx', 'data/survey.csv', 'deck.pptx')).toEqual([]);
  });
});

describe('what a skill is for', () => {
  const of = (name: string, description: string, tags?: string) => skillStack(skillText({ name, description }, tags));

  it('finds the ecosystem a skill names in its name, tags or opening sentence', () => {
    expect(of('flutter-add-widget-test', 'Add a widget test to a Flutter app.')).toEqual(['dart']);
    expect(of('modern-csharp-coding-standards', 'Write modern, high-performance code using records and pattern matching.')).toEqual(['dotnet']);
    expect(of('type-design-performance', 'Design .NET types for performance. Seal classes.')).toEqual(['dotnet']);
    expect(of('lint-rules', 'House lint rules.', 'python, ruff')).toEqual(['python']);
  });

  it('leaves general skills general, including ones that list frameworks in passing', () => {
    expect(of('writing-guidelines', 'Clear writing for documents and reports.')).toEqual([]);
    expect(of('seo-technical', 'Technical SEO audit: crawlability, Core Web Vitals and JavaScript rendering.')).toEqual([]);
    expect(of('arabic-design', 'Render Arabic text correctly. Use whenever styling Arabic in HTML/CSS/React/UI.')).toEqual([]);
    expect(of('plan-review', 'Review a plan before it is built.')).toEqual([]);
  });
});

describe('ranking by project stack', () => {
  const data = tempDir('stack');
  const root = path.join(data, 'skills');
  writeSkill(root, 'flutter-test', { name: 'flutter-add-widget-test', description: 'Add widget tests to a Flutter app.' });
  writeSkill(root, 'dart-test', { name: 'dart-add-unit-test', description: 'Add unit tests to Dart code.' });
  writeSkill(root, 'csharp', { name: 'csharp-testing', description: 'Write tests for C# code with xUnit.' });
  writeSkill(root, 'webapp', { name: 'webapp-testing', description: 'Test local web applications with tests in a browser.' });
  writeSkill(root, 'writing', { name: 'writing-guidelines', description: 'Clear writing for documents and reports.' });
  const config = loadConfig({ ...isolatedEnv(data), ACC_SKILL_ROOTS: root });
  const library = new SkillLibrary(config, () => []);
  const corpus = library.all();
  const id = (name: string) => corpus.find((s) => s.name === name)!.id;
  const projects: Record<string, string[]> = { dotnet: ['App.sln', 'Api/Api.csproj'], general: ['notes.md', 'plan.docx'] };
  const stacks = new SkillStacks(config, library, (dir) => files(...projects[dir]));
  const tuning = { ...routerTuning(config), relative: 0, minScore: 0 };
  const rank = (fit: ReturnType<SkillStacks['fit']>) => recommendSkills(corpus, { prompt: 'add tests', fit, tuning }).chosen;
  afterAll(() => removeTree(data));

  it('moves skills for an absent stack down with the reason, without hiding them, and lifts the project\'s own', () => {
    const plain = rank(null);
    const ranked = rank(stacks.fit('dotnet', corpus, new Set()));
    expect(ranked.map((c) => c.name).sort()).toEqual(plain.map((c) => c.name).sort());
    expect(ranked[0].name).toBe('csharp-testing');
    expect(ranked.find((c) => c.name === 'csharp-testing')!.reason).toMatch(/fits this project \(\.NET\)/);
    const flutter = ranked.find((c) => c.name === 'flutter-add-widget-test')!;
    expect(flutter.reason).toMatch(/for Flutter\/Dart; this project has none/);
    expect(ranked.indexOf(flutter)).toBeGreaterThan(ranked.findIndex((c) => c.name === 'webapp-testing'));
    expect(ranked.find((c) => c.name === 'webapp-testing')).toEqual(plain.find((c) => c.name === 'webapp-testing'));
  });

  it('keeps a demoted skill when it is the best match: the cutoff ignores the stack', () => {
    const fit = stacks.fit('dotnet', corpus, new Set());
    const r = recommendSkills(corpus, { prompt: 'flutter widget', fit, tuning: routerTuning(config) }).chosen;
    expect(r.map((c) => c.name)).toContain('flutter-add-widget-test');
  });

  it('never demotes a skill the person enabled for the project', () => {
    const fit = stacks.fit('dotnet', corpus, new Set([id('flutter-add-widget-test')]))!;
    expect(fit(id('flutter-add-widget-test'))).toEqual({ factor: 1, note: null });
    expect(fit(id('dart-add-unit-test')).factor).toBeLessThan(1);
  });

  it('changes nothing for a project with no code', () => {
    expect(stacks.fit('general', corpus, new Set())).toBeNull();
    expect(rank(stacks.fit('general', corpus, new Set()))).toEqual(rank(null));
  });
});
