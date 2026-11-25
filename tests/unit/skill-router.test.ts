import { describe, expect, it } from 'vitest';
import type { SkillSummary } from '../../contracts/api.ts';
import { recommendSkills as recommend, routerTuning } from '../../server/src/features/skills/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const tuning = routerTuning(loadConfig({}));
const recommendSkills = (corpus: SkillSummary[], input: Omit<Parameters<typeof recommend>[1], 'tuning'> & { tuning?: Partial<typeof tuning> }) => recommend(corpus, { ...input, tuning: { ...tuning, ...input.tuning } });

const skill = (name: string, description: string, collection = 'mine'): SkillSummary => ({ id: name, name, description, scope: 'user', collection, path: `/s/${name}/SKILL.md`, compatibility: null, projectId: null, sameName: 0 });

const library = [
  skill('xlsx', 'Create and edit spreadsheet files, excel workbooks, formulas and charts.'),
  skill('pptx', 'Create presentation slides and decks as pptx files.'),
  skill('seo-audit', 'Full website SEO audit of crawlability, schema and content.'),
  skill('tdd', 'Test-driven development: write a failing test first, then implement.'),
  skill('writing-guidelines', 'Clear writing guidelines for documents and reports.'),
  skill('pdf', 'Read, merge and fill PDF documents.'),
  skill('pdf-copy', 'Read, merge and fill PDF documents.'),
  skill('docker-deploy', 'Containerise and deploy services with docker.'),
];

const names = (prompt: string, stage?: 'build') => recommendSkills(library, { prompt, stage }).chosen.map((c) => c.name);

describe('the skill router', () => {
  it('picks the skill for an English task and names the matched words', () => {
    const r = recommendSkills(library, { prompt: 'Build me a presentation with slides for the board' });
    expect(r.chosen[0]).toMatchObject({ name: 'pptx' });
    expect(r.chosen[0].reason).toMatch(/slide/);
  });

  it('bridges Arabic tasks to English skills through the glossary, including clitics', () => {
    expect(names('جهز لي عرض تقديمي للاجتماع')).toEqual(['pptx']);
    expect(names('حلل جدول بيانات المبيعات')[0]).toBe('xlsx');
    expect(names('اعمل تدقيق لموقعنا وتحسين محركات البحث')).toContain('seo-audit');
  });

  it('says none is needed when nothing matches, in either language', () => {
    for (const prompt of ['What is the capital of France?', 'كم الساعة الآن؟', 'hello', '']) {
      expect(recommendSkills(library, { prompt })).toMatchObject({ chosen: [], noneNeeded: true });
    }
  });

  it('does not act on a single weak word in a description', () => {
    expect(names('make the default look nicer')).toEqual([]);
  });

  it('collapses near-identical skills into one and mentions the other', () => {
    const r = recommendSkills(library, { prompt: 'merge two pdf documents' });
    expect(r.chosen.map((c) => c.name)).toEqual(['pdf']);
    expect(r.chosen[0].reason).toContain('pdf-copy');
  });

  it('limits itself to the enabled ids and to the configured count', () => {
    expect(recommendSkills(library, { prompt: 'presentation slides and spreadsheet', enabledIds: ['pptx'] }).chosen.map((c) => c.name)).toEqual(['pptx']);
    expect(recommendSkills(library, { prompt: 'spreadsheet slides report test docker', tuning: { limit: 2 } }).chosen.length).toBeLessThanOrEqual(2);
  });

  it('treats the stage as a mild prior that never selects a skill by itself', () => {
    expect(names('please', 'build')).toEqual([]);
    const plain = recommendSkills(library, { prompt: 'write a test' }).chosen.find((c) => c.name === 'tdd')!.score;
    const staged = recommendSkills(library, { prompt: 'write a test', stage: 'build' }).chosen.find((c) => c.name === 'tdd')!.score;
    expect(staged).toBeGreaterThan(plain);
    expect(staged / plain).toBeLessThan(1.5);
  });
});
