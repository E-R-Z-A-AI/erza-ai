import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { inCatalog, isoWeek, languageOf, sessionCandidate, sessionsFrom, usedSkills } from '../support/skill-eval-sessions.ts';
import { tempDir } from '../support/fixture.ts';

const call = (name: string, summary: string, seq: number) => ({ kind: 'tool' as const, phase: 'call' as const, toolId: `t${seq}`, name, summary, seq, at: '2026-11-11T10:00:00Z', turn: 1 });
const prompt = (text: string) => ({ kind: 'prompt' as const, text, seq: 1, at: '2026-11-11T10:00:00Z', turn: 1 });
const record = (over: Partial<SessionRecord>): SessionRecord => ({ id: 'abcdef12-0000', provider: 'claude', projectId: 'p', projectName: 'p', root: 'r', title: 't', status: 'idle', createdAt: '2026-11-11T10:00:00Z', updatedAt: '2026-11-11T10:00:00Z', providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, events: [], ...over }) as SessionRecord;
const kitSkill = { id: 'k1', name: 'harness-kit', path: 'D:\\work\\crm\\.claude\\skills\\harness-kit\\SKILL.md', how: 'native' as const };

describe('week and language', () => {
  it('names the ISO week, across a year boundary too', () => {
    expect(isoWeek('2026-11-11T10:00:00Z')).toBe('2026-W46');
    expect(isoWeek('2026-11-09T00:00:00Z')).toBe('2026-W46');
    expect(isoWeek('2026-11-15T23:59:00Z')).toBe('2026-W46');
    expect(isoWeek('2027-01-01T12:00:00Z')).toBe('2026-W53');
  });

  it('calls a task English, Arabic or mixed by its letters', () => {
    expect(languageOf('add a button')).toBe('en');
    expect(languageOf('أضف زر التصدير للوحة الإدارة')).toBe('ar');
    expect(languageOf('أضف export لزر dashboard and API client')).toBe('mixed');
  });
});

describe('which skills a session used', () => {
  it('counts a given skill when a tool call opened its SKILL.md', () => {
    const r = record({ capabilities: { context: false, mcp: [], mcpSkipped: null, skills: [kitSkill] }, events: [call('Read', kitSkill.path, 2)] });
    expect(usedSkills(r)).toEqual(['harness-kit']);
  });

  it('counts Claude\'s Skill tool by name, a plugin skill by its folder, once when it is also a given skill', () => {
    const r = record({
      capabilities: { context: false, mcp: [], mcpSkipped: null, skills: [kitSkill] },
      events: [call('Skill', '{"skill":"harness-kit"}', 2), call('Skill', 'impeccable:polish', 3), call('Bash', 'ls', 4)],
    });
    expect(usedSkills(r).sort()).toEqual(['harness-kit', 'polish']);
  });

  it('finds none when nothing opened a skill', () => {
    expect(usedSkills(record({ capabilities: { context: false, mcp: [], mcpSkipped: null, skills: [kitSkill] }, events: [call('Bash', 'ls', 2)] }))).toEqual([]);
  });
});

describe('session candidates', () => {
  const withKit = { context: false, mcp: [], mcpSkipped: null, skills: [kitSkill] };

  it('labels an opened skill as required and a given but unopened one as acceptable', () => {
    const opened = sessionCandidate(record({ capabilities: withKit, events: [prompt('Set up the kit'), call('Read', kitSkill.path, 2)] }));
    expect(opened).toMatchObject({ week: '2026-W46', scenario: { language: 'en', skills: { required: ['harness-kit'], acceptable: [], none: false } } });
    const unopened = sessionCandidate(record({ capabilities: withKit, events: [prompt('Add a daily streak to the profile page')] }));
    expect(unopened).toMatchObject({ scenario: { skills: { required: [], acceptable: ['harness-kit'], none: true } } });
  });

  it('cuts boilerplate, and skips slash commands, empty tasks and sessions with no signal', () => {
    const cut = sessionCandidate(record({ capabilities: withKit, events: [prompt('Add a streak.\n\nRules for this task: do not stop processes')] }), 'Rules for this task:');
    expect(cut).toMatchObject({ scenario: { task: 'Add a streak.' } });
    expect(sessionCandidate(record({ capabilities: withKit, events: [prompt('/harness-init')] }))).toBe('command');
    expect(sessionCandidate(record({ events: [] }))).toBe('noTask');
    expect(sessionCandidate(record({ events: [prompt('what changed lately')] }))).toBe('noSignal');
  });

  it('groups the sessions of a copied data folder by week', () => {
    const data = tempDir('skill-sessions');
    fs.mkdirSync(path.join(data, 'sessions'));
    const write = (name: string, r: SessionRecord) => fs.writeFileSync(path.join(data, 'sessions', `${name}.json`), JSON.stringify(r));
    const caps = { context: false, mcp: [], mcpSkipped: null, skills: [kitSkill] };
    write('a', record({ id: 'a1', capabilities: caps, events: [prompt('First task here please')] }));
    write('b', record({ id: 'b1', createdAt: '2026-11-18T10:00:00Z', capabilities: caps, events: [prompt('Second task here please')] }));
    write('c', record({ id: 'c1', capabilities: caps, events: [prompt('/harness-init')] }));
    const { byWeek, skipped, sessions } = sessionsFrom(data);
    expect(sessions).toBe(3);
    expect([...byWeek.keys()].sort()).toEqual(['2026-W46', '2026-W47']);
    expect(skipped.command).toBe(1);
  });
});

describe('catalog filter', () => {
  it('drops scenarios needing a skill the catalog lacks and trims unknown acceptable ones', () => {
    const s = (required: string[], acceptable: string[]) => ({ id: 'x', language: 'en' as const, task: 't', stage: null, skills: { required, acceptable, none: !required.length, distractors: [] } });
    const { kept, dropped } = inCatalog([s(['a'], ['zz']), s(['missing'], []), s([], ['a', 'zz'])], new Set(['a']));
    expect(dropped).toBe(1);
    expect(kept.map((k) => k.skills.acceptable)).toEqual([[], ['a']]);
  });
});
