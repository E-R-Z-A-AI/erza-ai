import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillMergeDraft } from '../../../../../contracts/api.ts';
import { HttpError } from '../../../shared/http.ts';
import { isWithin } from '../../../shared/paths.ts';
import { parseSkillHead } from '../frontmatter.ts';
import type { SkillLibrary } from '../library.ts';
import type { SkillSources } from '../sources.ts';
import { specWarnings } from '../spec.ts';
import { URL_PATTERN } from '../disclosure.ts';
import type { MergeDrafts } from './drafts.ts';
import { renderSkill } from './skill-file.ts';

const PATH_LIKE = /[\w.~-]*(?:[\\/][\w.~-]+)+/g;
const LINK_TARGET = /\]\(\s*<?([^)\s>]+)/g;

interface Copy { rel: string; from: string }

// Files the body refers to by a relative path that exist in a source folder; anything that leaves a folder is refused.
function referencedFiles(body: string, dirs: string[], maxBytes: number): Copy[] {
  const text = body.replace(URL_PATTERN, ' ');
  const refs = new Set([...text.matchAll(LINK_TARGET)].map((m) => m[1]).concat([...text.matchAll(PATH_LIKE)].map((m) => m[0])));
  const copies = new Map<string, Copy>();
  let bytes = 0;
  for (const raw of refs) {
    const ref = raw.split('#')[0].replaceAll('\\', '/').replace(/^\.\//, '');
    if (!ref || ref.startsWith('/') || ref.startsWith('~') || /^[a-zA-Z]:/.test(ref)) continue;
    if (ref.split('/').includes('..')) throw new HttpError(`The body refers to ${raw}, outside the merged skills' folders; only files inside them can be brought along.`);
    const rel = path.normalize(ref);
    if (rel === 'SKILL.md') continue;
    for (const dir of dirs) {
      const full = path.join(dir, rel);
      if (!fs.existsSync(full)) continue;
      const real = fs.realpathSync.native(full);
      if (!isWithin(fs.realpathSync.native(dir), real)) throw new HttpError(`${raw} links outside its skill folder and cannot be brought along.`);
      if (!fs.statSync(real).isFile()) continue;
      const known = copies.get(rel);
      if (known && !fs.readFileSync(known.from).equals(fs.readFileSync(real))) throw new HttpError(`Two skills being merged have different files at ${ref}; rename one in the body.`, 409);
      if (!known) {
        bytes += fs.statSync(real).size;
        if (bytes > maxBytes) throw new HttpError(`The files the body refers to exceed ${maxBytes} bytes.`, 413);
        copies.set(rel, { rel, from: real });
      }
    }
  }
  return [...copies.values()];
}

function registerRoot(dir: string, library: SkillLibrary, sources: SkillSources): void {
  const { config } = library;
  if (config.skillRoots.some((r) => path.resolve(r) === dir) || sources.list().includes(dir)) return;
  if (sources.list().length >= config.skillSourceLimit) throw new HttpError(`At most ${config.skillSourceLimit} skill folders can be added; remove one under Skill folders first.`, 409);
  sources.add(dir);
}

// Writes a new skill folder; the skills it was merged from are only ever read.
export function saveMerge(draft: SkillMergeDraft, input: Record<string, unknown>, deps: { library: SkillLibrary; sources: SkillSources; drafts: MergeDrafts }): { id: string; name: string; path: string } {
  const { library, sources, drafts } = deps;
  const { config } = library;
  if (input.name !== undefined && typeof input.name !== 'string') throw new HttpError('name must be text.');
  if (input.body !== undefined && typeof input.body !== 'string') throw new HttpError('body must be text.');
  const text = (input.body as string | undefined) ?? draft.body;
  if (Buffer.byteLength(text) > config.skillMergeSourceBytes) throw new HttpError(`The skill is larger than ${config.skillMergeSourceBytes} bytes.`, 413);
  const head = parseSkillHead(text);
  const name = (input.name as string | undefined)?.trim() || head.fields.name || draft.name;
  const fields = { ...head.fields, name };
  const warnings = specWarnings(fields, name);
  if (warnings.length) throw new HttpError(`The merged skill does not meet the Agent Skills spec: ${warnings.join(' ')}`);

  fs.mkdirSync(config.mergedSkillsDir, { recursive: true });
  const root = fs.realpathSync.native(config.mergedSkillsDir);
  const target = path.join(root, name);
  const sourceDirs = draft.sources.map((s) => path.dirname(s.path));
  if (sourceDirs.some((d) => path.resolve(d) === target)) throw new HttpError(`${name} is one of the skills being merged; choose a new name so it stays untouched.`, 409);
  const ours = drafts.isOutput(target);
  library.refresh();
  const taken = library.all().find((s) => s.name.toLowerCase() === name && path.dirname(s.path) !== target);
  if (taken || (fs.existsSync(target) && !ours)) throw new HttpError(`A skill named ${name} already exists${taken ? ` at ${taken.path}` : ''}; choose another name.`, 409);

  const copies = referencedFiles(head.body, sourceDirs, config.skillMergeCopyBytes);
  // Saving over our own earlier output keeps the files its body still refers to.
  if (ours) for (const c of referencedFiles(head.body, [target], config.skillMergeCopyBytes)) if (!copies.some((k) => k.rel === c.rel)) copies.push(c);
  const temp = path.join(root, `.${name}.${randomUUID()}.tmp`);
  try {
    fs.mkdirSync(temp);
    fs.writeFileSync(path.join(temp, 'SKILL.md'), renderSkill(fields, head.metadata, head.body), 'utf8');
    for (const c of copies) {
      fs.mkdirSync(path.dirname(path.join(temp, c.rel)), { recursive: true });
      fs.copyFileSync(c.from, path.join(temp, c.rel));
    }
    registerRoot(root, library, sources);
    if (ours) fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(temp, target);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  drafts.markOutput(target);
  library.refresh();
  const saved = library.all().find((s) => path.dirname(s.path) === target);
  if (!saved) throw new HttpError(`The merged skill was written to ${target} but the library does not list it; rescan the library.`, 500);
  return { id: saved.id, name: saved.name, path: saved.path };
}
