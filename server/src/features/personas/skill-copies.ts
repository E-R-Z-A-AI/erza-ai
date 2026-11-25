import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PersonaV2 } from '../../../../contracts/api.ts';

// The shape of a session skill, kept structural so personas never import the sessions feature.
export interface OwnSkillCopy { id: string; name: string; description: string; path: string; scope: 'user'; collection: string }

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const SHA_CHARS = 16;
const fileOf = (s: PersonaV2['skills']['own'][number]) => `---\nname: ${JSON.stringify(s.name)}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}\n`;

// The store holds the bodies; a session reads a copy, rewritten whenever it is missing or no longer matches.
// shortcut: older copies of an edited skill stay on disk; prune them if the folder grows.
export function copyOwnSkills(dir: string, persona: Pick<PersonaV2, 'id' | 'skills'>): OwnSkillCopy[] {
  if (!persona.skills.own.length || !SAFE_ID.test(persona.id)) return [];
  return persona.skills.own.map((s) => {
    const text = fileOf(s);
    const folder = path.join(dir, persona.id, `${s.id}-${sha(s.body).slice(0, SHA_CHARS)}`);
    const file = path.join(folder, 'SKILL.md');
    let current: string | null = null;
    try { current = fs.lstatSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null; } catch { current = null; }
    if (current === null || sha(current) !== sha(text)) {
      fs.rmSync(file, { force: true, recursive: true });
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(file, text);
    }
    return { id: `persona:${persona.id}:${s.id}`, name: s.name, description: s.description, path: file, scope: 'user', collection: 'persona' };
  });
}
