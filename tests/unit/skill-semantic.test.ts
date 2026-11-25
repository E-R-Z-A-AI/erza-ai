import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SkillSummary } from '../../contracts/api.ts';
import { recommendSkills as recommend, routerTuning } from '../../server/src/features/skills/index.ts';
import { SkillVectors } from '../../server/src/features/skills/semantic.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';
import { FakeEmbeddings } from '../support/model-fakes.ts';

const tuning = routerTuning(loadConfig({}));
const skill = (name: string, description: string): SkillSummary => ({ id: name, name, description, scope: 'user', collection: 'mine', path: `/s/${name}/SKILL.md`, compatibility: null, projectId: null, sameName: 0 });

const corpus = [
  skill('xlsx', 'Create and edit spreadsheet files, excel workbooks, formulas and charts.'),
  skill('pptx', 'Create presentation slides and decks as pptx files.'),
  skill('tdd', 'Test-driven development: write a failing test first, then implement.'),
  skill('docker-deploy', 'Containerise and deploy services with docker.'),
];

describe('hybrid skill router', () => {
  it('without a semantic map the result is the lexical one, with "matched <words>" reasons', () => {
    const lexical = recommend(corpus, { prompt: 'presentation slides', tuning });
    for (const none of [undefined, null]) {
      const r = recommend(corpus, { prompt: 'presentation slides', semantic: none, tuning });
      expect({ ...r, durationMs: 0 }).toEqual({ ...lexical, durationMs: 0 });
    }
    expect(lexical.chosen[0]!.reason).toMatch(/^matched presentation, slides$/);
  });

  it('reasons say words, meaning, or both', () => {
    const semantic = new Map([['pptx', 0.8], ['xlsx', 0.1], ['tdd', 0.1], ['docker-deploy', 0.9]]);
    const r = recommend(corpus, { prompt: 'presentation slides', semantic, tuning });
    const byName = Object.fromEntries(r.chosen.map((c) => [c.name, c.reason]));
    expect(byName.pptx).toMatch(/^matched by words and meaning \(0\.80\): /);
    expect(byName['docker-deploy']).toBe('matched by meaning (0.90)');

    const wordsOnly = recommend(corpus, { prompt: 'presentation slides', semantic: new Map([['pptx', 0.1]]), tuning });
    expect(wordsOnly.chosen).toHaveLength(1);
    expect(wordsOnly.chosen[0]!.reason).toMatch(/^matched by words: /);
  });

  it('meaning alone finds a skill the words miss, but only above the minimum', () => {
    const below = recommend(corpus, { prompt: 'zzz', semantic: new Map([['tdd', tuning.semanticMin - 0.01]]), tuning });
    expect(below).toMatchObject({ chosen: [], noneNeeded: true });
    const above = recommend(corpus, { prompt: 'zzz', semantic: new Map([['tdd', tuning.semanticMin + 0.3]]), tuning });
    expect(above.chosen.map((c) => c.name)).toEqual(['tdd']);
  });

  it('respects the enabled ids even when meaning favours a skill outside them', () => {
    const r = recommend(corpus, { prompt: 'zzz', enabledIds: ['pptx'], semantic: new Map([['tdd', 0.99], ['pptx', tuning.semanticMin + 0.05]]), tuning });
    expect(r.chosen.map((c) => c.name)).toEqual(['pptx']);
  });
});

describe('skill vectors', () => {
  const library = [skill('cars', 'Everything about a car or vehicle.'), skill('fruit', 'Apple and banana recipes.')];
  const file = () => path.join(tempDir('sv'), 'v.json');
  const make = (svc: FakeEmbeddings | null, vectorsFile = file()) => new SkillVectors(loadConfig({ ACC_SKILL_VECTORS_FILE: vectorsFile }), () => svc);

  it('is off with no service; indexes in the background; scores are null until every skill has a vector', async () => {
    expect(make(null).status(library)).toEqual({ state: 'off', service: null, vectors: 0, skills: 2 });
    expect(await make(null).scores(library, 'car')).toBeNull();

    const v = make(new FakeEmbeddings());
    v.ensure(library);
    expect(v.status(library).state).toBe('indexing');
    expect(v.status(library).state).toBe('indexing');
    await vi.waitFor(() => expect(v.status(library)).toEqual({ state: 'ready', service: 'fake:a', vectors: 2, skills: 2 }));
    const scores = (await v.scores(library, 'automobile'))!;
    expect(scores.get('cars')).toBeCloseTo(1);
    expect(scores.get('fruit')).toBeCloseTo(0);
  });

  it('persists vectors, reloads them without re-embedding, and re-embeds only a changed description', async () => {
    const f = file();
    const first = make(new FakeEmbeddings(), f);
    first.ensure(library);
    await vi.waitFor(() => expect(first.status(library).state).toBe('ready'));
    expect(fs.existsSync(f)).toBe(true);

    const again = new FakeEmbeddings();
    const second = make(again, f);
    expect(second.status(library).state).toBe('ready');
    second.ensure(library);
    expect(again.calls).toEqual([]);

    const changed = [library[0]!, skill('fruit', 'Now about a budget and invoice.')];
    second.ensure(changed);
    await vi.waitFor(() => expect(second.status(changed).state).toBe('ready'));
    expect(again.calls.flatMap((c) => c.texts)).toEqual(['fruit\nNow about a budget and invoice.']);

    expect(make(new FakeEmbeddings('fake:b'), f).status(library).state).toBe('indexing');
  });

  it('after a failed build reports failed and does not retry within the retry window', async () => {
    const svc = new FakeEmbeddings();
    svc.failWhen = () => true;
    const v = make(svc);
    v.ensure(library);
    await vi.waitFor(() => expect(v.status(library).state).toBe('failed'));
    const calls = svc.calls.length;
    v.ensure(library);
    expect(await v.scores(library, 'car')).toBeNull();
    expect(svc.calls.length).toBe(calls);
  });
});
