import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from '../../shared/http.ts';
import { stripHidden } from '../../shared/scan.ts';
import { writeAtomic } from '../../shared/store.ts';
import { parseSkillHead } from './frontmatter.ts';
import type { SkillLibrary } from './library.ts';
import { specWarnings } from './spec.ts';

export function skillText(library: SkillLibrary, id: string): { name: string; text: string } | null {
  const skill = library.find(id);
  if (!skill) return null;
  try { return { name: skill.name, text: fs.readFileSync(skill.path, 'utf8') }; } catch { return null; }
}

// The frontmatter, fences included, as written; an open fence never closed makes the whole text the head.
function headOf(text: string): string {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const open = /^---[ \t]*\n/.exec(clean);
  if (!open) return '';
  const close = /^---[ \t]*$/m.exec(clean.slice(open[0].length));
  return close ? clean.slice(0, open[0].length + close.index + close[0].length) : clean;
}

// The head carries the name and every grant (allowed-tools, hooks, model, invocation), so a proposed change keeps it word for word.
export function skillChangeRefusal(before: string, after: string): string | null {
  return headOf(before) === headOf(after) ? null : 'A change to a skill keeps its frontmatter (name, allowed-tools and the rest) as it is; only the instructions below it can change.';
}

// A skill's own text replaced in place; its frontmatter stays, and what is written still meets the spec and carries no hidden characters.
export function reviseSkill(library: SkillLibrary, id: string, text: string): void {
  const skill = library.find(id);
  const held = skillText(library, id);
  if (!skill || !held) throw new HttpError('That skill is no longer in the library.', 410);
  if (stripHidden(text).removed) throw new HttpError('The new text holds hidden characters, so it was not written.', 422);
  if (Buffer.byteLength(text) > library.config.skillMergeSourceBytes) throw new HttpError(`The skill is larger than ${library.config.skillMergeSourceBytes} bytes.`, 413);
  const refused = skillChangeRefusal(held.text, text);
  if (refused) throw new HttpError(refused, 422);
  const head = parseSkillHead(text);
  const warnings = specWarnings(head.fields, path.basename(path.dirname(skill.path)));
  if (warnings.length) throw new HttpError(`The new text does not meet the Agent Skills spec: ${warnings.join(' ')}`, 422);
  writeAtomic(skill.path, text);
  library.refresh();
}
