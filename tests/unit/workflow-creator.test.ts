import { describe, expect, it } from 'vitest';
import type { NodeInfo, WorkflowPreset } from '../../contracts/workflows.ts';
import { buildEntries, groups, recentOf, remember, search, services } from '../../web/src/features/workflows/creator/catalog.ts';
import { CATEGORIES, categoryOf, iconOf } from '../../web/src/features/workflows/creator/categories.ts';

const info = (type: string, category: NodeInfo['category'] | string, summary = `Does ${type}.`): NodeInfo => ({ type, category: category as NodeInfo['category'], ports: { in: ['in'], out: ['next'] }, help: { summary, example: 'x' }, config: {} });
const preset = (id: string, service: string, title: string): WorkflowPreset => ({ id, service, title, summary: `${title} in ${service}.`, type: 'tool.mcp', config: {}, fields: [] });

const INFOS = [
  info('flow.router', 'flow'), info('trigger.manual', 'trigger'), info('agent.loop', 'agent', 'Works on its own with tools you allow.'), info('model.call', 'model'),
  info('data.set', 'data'), info('flow.wait', 'flow'), info('human.approval', 'human'), info('project.files', 'project'), info('tool.mcp', 'tool'), info('odd.thing', 'oddity'),
];
const PRESETS = [preset('slack.post', 'Slack', 'Post a message'), preset('github.issue', 'GitHub', 'Create an issue'), preset('github.comment', 'GitHub', 'Comment')];

describe('the steps menu groups', () => {
  const all = buildEntries(INFOS, PRESETS);

  it('put the groups in the table order and give an unknown category a group of its own, last', () => {
    expect(groups(all).map((g) => g.category.id)).toEqual(['start', 'ai', 'flow', 'data', 'tools', 'human', 'time', 'project', 'oddity']);
    expect(groups(all).at(-1)!.category.title).toBe('Oddity');
  });

  it('send wait to Time and give every step type an icon and a short name', () => {
    expect(categoryOf('flow.wait', 'flow').id).toBe('time');
    expect(categoryOf('agent.persona', 'agent').id).toBe('ai');
    expect(all.filter((e) => e.type !== 'odd.thing').every((e) => e.name.length > 0 && (e.kind === 'preset' || e.name !== e.type))).toBe(true);
    expect(CATEGORIES.map((c) => c.id)).toEqual(['start', 'ai', 'flow', 'data', 'tools', 'human', 'time', 'project']);
  });

  it('put the project steps in their own group with their own icons', () => {
    expect(['project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.card'].every((t) => iconOf(t, 'project') !== categoryOf(t, 'project').icon)).toBe(true);
    expect(categoryOf('project.files', 'project').id).toBe('project');
  });

  it('list presets under their service, after the plain steps of the group', () => {
    const tools = groups(all).find((g) => g.category.id === 'tools')!;
    expect(services(tools.entries).map((s) => [s.service, s.entries.length])).toEqual([[null, 1], ['GitHub', 2], ['Slack', 1]]);
  });

  it('leave out a preset whose step type this server does not have', () => {
    expect(buildEntries([info('flow.end', 'flow')], PRESETS)).toHaveLength(1);
  });
});

describe('searching the steps', () => {
  const all = buildEntries(INFOS, PRESETS);

  it('needs every word, in the name, the service, the type or the hint', () => {
    expect(search(all, 'slack post').map((e) => e.key)).toEqual(['preset:slack.post']);
    expect(search(all, 'tools allow').map((e) => e.key)).toEqual(['agent.loop']);
    expect(search(all, 'nothing like this')).toEqual([]);
    expect(search(all, '  ')).toHaveLength(all.length);
  });

  it('puts a name that starts with the word before one that only contains it', () => {
    const names = search(all, 'ask').map((e) => e.name);
    expect(names[0]).toBe('Ask a model');
    expect(names).toContain('Ask for approval');
    expect(search(all, 'github').map((e) => e.service)).toEqual(['GitHub', 'GitHub']);
  });
});

describe('recent steps', () => {
  it('keep the newest first, once each, up to the limit', () => {
    expect(remember(['a', 'b', 'c'], 'c', 3)).toEqual(['c', 'a', 'b']);
    expect(remember(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });

  it('skip a step the server no longer has', () => {
    const all = buildEntries(INFOS, PRESETS);
    expect(recentOf(all, ['tool.mcp', 'gone.step', 'preset:slack.post']).map((e) => e.key)).toEqual(['tool.mcp', 'preset:slack.post']);
  });
});
