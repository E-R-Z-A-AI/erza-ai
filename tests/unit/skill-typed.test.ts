import { describe, expect, it } from 'vitest';
import type { SkillChoice } from '../../contracts/api.ts';
import { refineTyped, type TypedSkillInput, type TypedSkillOptions } from '../../server/src/features/skills/intent/typed.ts';
import { noul, ScriptedDecisions } from '../support/decision-fakes.ts';

const sk = (id: string): SkillChoice => ({ id, name: id, score: 1, reason: 'words' });
const input: TypedSkillInput = { task: 'make a pdf', stage: null, candidates: [sk('pdf'), sk('docx'), sk('sql')], deterministic: [sk('docx')], describe: (id) => `does ${id}` };
const options: TypedSkillOptions = { threshold: 0.7, timeoutMs: 1000, maxCandidates: 40, maxSkills: 3, descriptionChars: 100, keepWords: false };
const all = (a: number, b: number, c: number) => ({ skill_0: noul(a), skill_1: noul(b), skill_2: noul(c) });

describe('typed skill suggestions', () => {
  it('asks one noul per candidate and marks those above the threshold, most likely first', async () => {
    const d = new ScriptedDecisions(all(0.8, 0.95, 0.1));
    const r = await refineTyped(d, input, options);
    expect(Object.keys(d.calls[0]!.questions)).toHaveLength(3);
    expect(r).toMatchObject({ typed: true, model: 'fake-decisions', fallback: null, noneNeeded: false });
    expect(r!.chosen.map((c) => c.id)).toEqual(['docx', 'pdf']);
  });

  it('keeps the word picks beside them when configured', async () => {
    const r = await refineTyped(new ScriptedDecisions(all(0.9, 0.2, 0.1)), input, { ...options, keepWords: true });
    expect(r!.chosen.map((c) => c.id)).toEqual(['pdf', 'docx']);
  });

  it('says none is needed only when every answer is clearly no', async () => {
    expect(await refineTyped(new ScriptedDecisions(all(0.1, 0.2, 0.05)), input, options)).toMatchObject({ chosen: [], noneNeeded: true });
  });

  it('returns null, so the older path runs, when unsure, on error, or with a missing answer', async () => {
    expect(await refineTyped(new ScriptedDecisions(all(0.5, 0.4, 0.1)), input, options)).toBeNull();
    expect(await refineTyped(new ScriptedDecisions(new Error('down')), input, options)).toBeNull();
    expect(await refineTyped(new ScriptedDecisions({ skill_0: noul(0.9) }), input, options)).toBeNull();
    expect(await refineTyped(new ScriptedDecisions(), { ...input, candidates: [] }, options)).toBeNull();
  });
});
