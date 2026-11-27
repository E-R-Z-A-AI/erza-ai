import fs from 'node:fs';
import path from 'node:path';
import type { KitDecisionInput, KitRecord, MemoryKitResponse } from '../../../../contracts/api.ts';
import { writeAtomic } from '../../shared/atomic-write.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isWithin, PathError, readText, resolveInside } from '../../shared/paths.ts';

const NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DECISIONS = '.agents/decisions';
const LEARN = '.agents/learn';
const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();

export const kitInstalled = (root: string): boolean => fs.existsSync(path.join(root, '.agents', 'ROUTER.md')) || fs.existsSync(path.join(root, DECISIONS));

// The project's own decisions/ and learn/ records, as the kit writes them; README.md and _TEMPLATE.md are not records.
export function readKit(root: string, config: Config): MemoryKitResponse {
  const records = (folder: string): KitRecord[] => {
    let names: string[];
    try { names = fs.readdirSync(path.join(root, folder)).filter((n) => n.endsWith('.md') && !n.startsWith('_') && n.toLowerCase() !== 'readme.md'); } catch { return []; }
    return names.flatMap((n) => {
      const rel = `${folder}/${n}`;
      const text = readText(root, path.join(root, rel), config.fileLimitChars);
      if (text === null) return [];
      const title = /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? n.slice(0, -3);
      return [{ path: rel, title, date: /\*\*Decided:\*\*\s*(\d{4}-\d{2}-\d{2})/.exec(text)?.[1] ?? null, status: /\*\*Status:\*\*\s*([A-Z]+)/.exec(text)?.[1] ?? null }];
    }).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.path.localeCompare(b.path)).slice(0, config.memoryKitRecordLimit);
  };
  return { installed: kitInstalled(root), decisions: records(DECISIONS), lessons: records(LEARN) };
}

export function slugFor(ruling: string, today: string): string {
  const slug = ruling.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return slug || `decision-${today}`;
}

// The kit's decisions/_TEMPLATE.md shape, filled: the ruling as the title, the reopen trigger required.
export function decisionMarkdown(input: { ruling: string; why: string; alternative?: string; reopen: string; entryId?: string }, today: string): string {
  const alt = input.alternative?.trim();
  return [
    `# ${oneLine(input.ruling)}`,
    `**Decided:** ${today} · **Status:** SETTLED by the owner, ${today} · **Spec:** none`,
    `> **${oneLine(input.ruling)}** Do not re-litigate: reopen only when the trigger below actually fires.`,
    `## Why not ${alt ? oneLine(alt) : 'the obvious alternative'}`, input.why.trim(),
    '## The alternative, and why it was not taken now', alt || 'No alternative was recorded.',
    '## What would change this', input.reopen.trim(),
    '## Related', `Saved from ERZA memory${input.entryId ? ` (entry \`${input.entryId}\`)` : ''}.`,
  ].join('\n\n') + '\n';
}

// Writes .agents/decisions/<name>.md inside the project and lists it in the folder's README table when there is one.
export function writeDecision(root: string, body: Record<string, unknown>, today: string): { path: string } {
  const text = (k: keyof KitDecisionInput, required: boolean) => {
    const v = body[k];
    if (v !== undefined && typeof v !== 'string') throw new HttpError(`${k} must be text.`);
    if (required && !(v as string | undefined)?.trim()) throw new HttpError(`Write ${k === 'reopen' ? 'what would change this decision' : `the ${k}`} first.`);
    return (v as string | undefined)?.trim() || undefined;
  };
  const input = { ruling: text('ruling', true)!, why: text('why', true)!, reopen: text('reopen', true)!, alternative: text('alternative', false), entryId: text('entryId', false) };
  if (!kitInstalled(root)) throw new HttpError('This project has no Agent Harness Kit; install it from the project overview first.', 409);
  const name = text('name', false) ?? slugFor(input.ruling, today);
  if (!NAME.test(name)) throw new PathError('A decision file name is lowercase letters, digits and dashes only.');
  const file = resolveInside(root, `${DECISIONS}/${name}.md`);
  const dir = path.dirname(file);
  // A junctioned .agents or decisions folder must not lead outside the project, before or after the folder is made.
  const inside = (p: string) => isWithin(fs.realpathSync.native(root), fs.realpathSync.native(p));
  if (!inside(path.join(root, '.agents'))) throw new PathError('Only paths inside the project are allowed.');
  fs.mkdirSync(dir, { recursive: true });
  if (!inside(dir)) throw new PathError('Only paths inside the project are allowed.');
  if (fs.existsSync(file)) throw new HttpError(`${DECISIONS}/${name}.md already exists; choose another name.`, 409);
  fs.writeFileSync(file, decisionMarkdown(input, today), { encoding: 'utf8', flag: 'wx' });
  const readme = path.join(dir, 'README.md');
  if (fs.existsSync(readme) && inside(readme)) {
    const current = fs.readFileSync(readme, 'utf8');
    if (/\| File \| Ruling \| Status \|/.test(current) && current.trimEnd().split('\n').at(-1)?.startsWith('|')) {
      writeAtomic(readme, `${current.trimEnd()}\n| \`${name}.md\` | ${oneLine(input.ruling).replace(/\|/g, '\\|')} | SETTLED |\n`);
    }
  }
  return { path: `${DECISIONS}/${name}.md` };
}
