import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { caseInsensitiveFs } from '../../../shared/paths.ts';
import type { SessionSkill } from './types.ts';

const same = (a: string, b: string) => (caseInsensitiveFs ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

function pluginName(skillFile: string, fallback: string): string {
  try {
    const manifest = path.join(skillFile, '..', '..', '..', '.claude-plugin', 'plugin.json');
    const name = (JSON.parse(fs.readFileSync(manifest, 'utf8')) as { name?: unknown }).name;
    return typeof name === 'string' && name ? name : fallback;
  } catch { return fallback; }
}

// Claude names a skill by its folder, not the name in its SKILL.md, and a plugin's as plugin:folder. It loads them
// natively only from its own skills folder, this project's .claude/skills and installed plugins.
export function claudeSkillName(skill: SessionSkill, root: string): string | null {
  const folder = path.dirname(skill.path);
  const name = path.basename(folder);
  if (skill.scope === 'plugin') return `${pluginName(skill.path, skill.collection)}:${name}`;
  const skills = path.dirname(folder);
  const dotClaude = path.dirname(skills);
  if (path.basename(skills) !== 'skills') return null;
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const native = skill.scope === 'project' ? path.basename(dotClaude) === '.claude' && same(path.dirname(dotClaude), root) : same(dotClaude, home);
  return native ? name : null;
}
