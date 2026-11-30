import { describe, expect, it } from 'vitest';
import { planGlobal, planProject, PRIMARY, PROJECT_MAIN } from '../../web/src/app/navPlan.ts';
import { resolveDeveloperTools } from '../../web/src/shared/developerTools.ts';

const GLOBAL = ['guide', 'mcp', 'projects', 'home', 'workflows', 'inbox', 'models', 'memory', 'chats', 'skills', 'activity', 'personas', 'schedules', 'apps', 'packs', 'map', 'dashboard'];
const PROJECT = ['kit', 'overview', 'sessions', 'permissions', 'project-settings', 'work', 'harness', 'knowledge', 'artifacts'];
const everything = (p: Record<string, string[]>) => Object.values(p).flat().sort();

describe('the side rail', () => {
  it('leads with ERZA, Inbox, Chats and Projects in both modes', () => {
    for (const developer of [true, false]) expect(planGlobal(GLOBAL, developer, 'home').primary).toEqual(['home', 'inbox', 'chats', 'projects']);
    expect(PRIMARY).toEqual(['home', 'inbox', 'chats', 'projects']);
  });
  it('lists Chats, Board, Files and Permissions first inside a project', () => {
    expect(PROJECT_MAIN).toEqual(['sessions', 'work', 'artifacts', 'permissions']);
    expect(planProject(PROJECT, false, 'home').main).toEqual(PROJECT_MAIN);
    expect(planProject(PROJECT, true, 'home').main.slice(0, 4)).toEqual(PROJECT_MAIN);
  });
  it('hides the developer screens until developer tools are on', () => {
    const plain = everything(planGlobal(GLOBAL, false, 'home'));
    for (const id of ['workflows', 'models', 'skills', 'mcp', 'packs', 'apps']) expect(plain).not.toContain(id);
    expect(everything(planProject(PROJECT, false, 'home'))).not.toContain('harness');
    expect(everything(planProject(PROJECT, false, 'home'))).not.toContain('kit');
  });
  it('never hides Permissions or Activity', () => {
    expect(planProject(PROJECT, false, 'home').main).toContain('permissions');
    expect(planGlobal(GLOBAL, false, 'home').more).toContain('activity');
  });
  it('lists every screen with developer tools on', () => {
    expect(everything(planGlobal(GLOBAL, true, 'home'))).toEqual([...GLOBAL].sort());
    expect(everything(planProject(PROJECT, true, 'home'))).toEqual([...PROJECT].sort());
  });
  it('always lists the screen on show', () => {
    expect(planGlobal(GLOBAL, false, 'models').more).toContain('models');
    expect(planProject(PROJECT, false, 'kit').more).toContain('kit');
  });
});

describe('developer tools', () => {
  it('turn on with a git repository until the person chooses', () => {
    expect(resolveDeveloperTools(null, false)).toBe(false);
    expect(resolveDeveloperTools(null, true)).toBe(true);
    expect(resolveDeveloperTools(false, true)).toBe(false);
    expect(resolveDeveloperTools(true, false)).toBe(true);
  });
});
