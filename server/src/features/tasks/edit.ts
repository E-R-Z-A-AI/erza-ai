import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_EDITABLE_STATES, KIT_REF } from '../../../../contracts/board.ts';
import type { TaskEdit } from '../../../../contracts/api.ts';
import { renameRetrying } from '../../shared/atomic-write.ts';
import type { TasksConfig } from '../../shared/config/tasks.ts';
import { HttpError } from '../../shared/http.ts';
import { listField, splitFrontmatter } from '../../shared/markdown.ts';
import { resolveInside } from '../../shared/paths.ts';
import { contractFiles } from './contracts.ts';
import { norm, projectProtected, protectedHits, tooBroad } from './protect.ts';
import { INSTRUCTIONS_COPY_HEADING, setSection } from './sections.ts';

const FILES = { contract: 'CONTRACT.md', json: 'contract.json', prompt: 'PROMPT.md' } as const;
const BACK = String.fromCharCode(92);

interface Located { dir: string; state: string; fields: Record<string, string> }

function locate(root: string, ref: string): Located {
  if (!KIT_REF.test(ref)) throw new HttpError('ref must look like S-001/T-001.');
  const found: Located[] = [];
  for (const file of contractFiles(root, true)) {
    const { fields } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    if (`${fields.scope ?? ''}/${fields.id ?? ''}` !== ref) continue;
    const dir = path.dirname(file);
    found.push({ dir, fields, state: path.relative(root, dir).split(path.sep).includes('done') ? 'done' : (fields.state ?? 'unknown') });
  }
  if (found.length === 0) throw new HttpError('No such task in this project.', 404);
  if (found.length > 1) throw new HttpError(`${ref} is carried by more than one task folder, so nothing is written until that is sorted out.`, 409, 'task-ambiguous');
  return found[0];
}

function requireEditable(ref: string, state: string): void {
  if (KIT_EDITABLE_STATES.includes(state)) return;
  throw new HttpError(`${ref} is ${state}, so its contract is locked. The kit only lets a task change before an agent claims it (draft, ready or blocked). Ask the agent to send a scope request, or release the task first.`, 409, 'task-locked');
}

export function assertEditable(root: string, ref: string): void {
  const { state } = locate(root, ref);
  requireEditable(ref, state);
}

const target = (root: string, dir: string, name: string) => resolveInside(root, path.relative(root, path.join(dir, name)).split(path.sep).join('/'));

// A link would carry the write somewhere else; the final file must be a plain file of its own.
function refuseLinked(file: string): void {
  let st: fs.Stats;
  try { st = fs.lstatSync(file); } catch { return; }
  if (st.isSymbolicLink() || st.nlink > 1 || !st.isFile()) throw new HttpError(`${path.basename(file)} is a link or shared file, so ERZA will not write through it.`, 409, 'task-linked');
}

interface Staged { commit: () => void; discard: () => void }

function stage(file: string, text: string): Staged {
  refuseLinked(file);
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, text, 'utf8');
  return { commit: () => renameRetrying(temp, file), discard: () => fs.rmSync(temp, { force: true }) };
}

function commitAll(staged: Staged[]): void {
  try { for (const s of staged) s.commit(); } finally { for (const s of staged) s.discard(); }
}

const BREAKS = new Set([0, 10, 13, 0x85, 0x2028, 0x2029]);
const hasBreak = (v: string): boolean => [...v].some((ch) => BREAKS.has(ch.charCodeAt(0)));

function oneLine(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || hasBreak(value) || value.length > max) throw new HttpError(`${label} must be one line of at most ${max} characters.`);
  return value.trim();
}

export function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > max) throw new HttpError(`${label} must be text of at most ${max} characters.`);
  if (/^#{1,2}\s/m.test(value)) throw new HttpError(`${label} cannot contain a heading; it would split the contract.`);
  return value.trim();
}

function list(value: unknown, label: string, c: TasksConfig): string[] {
  if (!Array.isArray(value) || value.length > c.taskListMax) throw new HttpError(`${label} must be a list of at most ${c.taskListMax} lines.`);
  return value.map((v) => oneLine(v, `Each ${label} line`, c.taskItemChars));
}

function safeWrite(p: string): string {
  if (p.startsWith('/') || p.startsWith(BACK) || /^[a-zA-Z]:/.test(p) || p.split(BACK).join('/').split('/').includes('..')) throw new HttpError(`"${p}" is outside the project; an allowed write is a path or pattern inside it.`);
  if (tooBroad(p)) throw new HttpError(`"${p}" would let the task write almost anywhere; name a folder or file, such as src/feature/**.`);
  return norm(p);
}

export function validWrites(value: unknown, c: TasksConfig): string[] {
  return list(value, 'allowed writes', c).map(safeWrite);
}

// What the owner must confirm before these paths may be written: the project's protected scopes plus the configured list.
export function protectedWrites(root: string, writes: string[], c: TasksConfig, limitChars: number): string[] {
  return protectedHits(writes, [...c.taskProtectedPaths, ...projectProtected(root, limitChars)]);
}

function setFrontmatter(contract: string, key: string, value: string): string {
  const eol = contract.includes('\r\n') ? '\r\n' : '\n';
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(contract);
  if (!m) throw new HttpError('CONTRACT.md has no frontmatter to edit.', 409);
  const lines = m[1].split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at >= 0 && key === 'writes' && lines[at].slice(key.length + 1).trim() === '' && /^\s+\S|^\s*-\s/.test(lines[at + 1] ?? '')) {
    throw new HttpError('This older contract keeps writes as a multi-line list, which ERZA does not rewrite. Move them to contract.json first.', 409, 'task-legacy-writes');
  }
  if (at < 0) lines.push(`${key}: ${value}`); else lines[at] = `${key}: ${value}`;
  return `---${eol}${lines.join(eol)}${eol}---${contract.slice(m[0].length)}`;
}

function setWrites(root: string, dir: string, contract: string, fields: Record<string, string>, writes: string[]): { contract: string; json: string | null; old: string[] } {
  const jsonFile = target(root, dir, FILES.json);
  if (fs.existsSync(jsonFile) || isLink(jsonFile)) {
    refuseLinked(jsonFile);
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) as Record<string, unknown>; } catch { throw new HttpError('contract.json is not valid JSON; fix it before editing the task here.', 409); }
    const old = Array.isArray(raw.writes) ? raw.writes.filter((x): x is string => typeof x === 'string') : [];
    return { contract, json: `${JSON.stringify({ ...raw, writes }, null, 2)}\n`, old };
  }
  if (writes.some((w) => /[,[\]]/.test(w))) throw new HttpError('This older contract keeps writes in a one-line list, so a path cannot contain a comma or bracket.');
  return { contract: setFrontmatter(contract, 'writes', `[${writes.join(', ')}]`), json: null, old: listField(fields.writes) };
}

const isLink = (file: string): boolean => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };

function oldWrites(root: string, dir: string, fields: Record<string, string>): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(target(root, dir, FILES.json), 'utf8')) as { writes?: unknown };
    if (Array.isArray(raw.writes)) return raw.writes.filter((x): x is string => typeof x === 'string');
  } catch { /* an older contract keeps them in the frontmatter */ }
  return listField(fields.writes);
}

// Only paths the task does not already hold need the owner's confirmation.
export function newProtectedWrites(root: string, ref: string, writes: string[], c: TasksConfig, limitChars: number): string[] {
  const { dir, fields } = locate(root, ref);
  const held = new Set(oldWrites(root, dir, fields).map((o) => norm(o)));
  return protectedWrites(root, writes.filter((w) => !held.has(w)), c, limitChars);
}

export interface EditOutcome { fields: string[]; writes: { old: string[]; next: string[] } | null; protectedPaths: string[] }

export function editTask(root: string, ref: string, patch: TaskEdit, c: TasksConfig, opts: { confirmProtected: boolean; limitChars: number }): EditOutcome {
  const { dir, state, fields } = locate(root, ref);
  requireEditable(ref, state);
  const contractFile = target(root, dir, FILES.contract);
  refuseLinked(contractFile);
  let contract = fs.readFileSync(contractFile, 'utf8');
  let json: string | null = null;
  let writes: EditOutcome['writes'] = null;
  let protectedPaths: string[] = [];
  if (patch.title !== undefined) contract = setFrontmatter(contract, 'title', oneLine(patch.title, 'The title', c.taskTitleChars));
  if (patch.goal !== undefined) contract = setSection(contract, 'Goal', cleanText(patch.goal, 'The goal', c.taskTextChars));
  if (patch.outOfScope !== undefined) contract = setSection(contract, 'Out of scope', cleanText(patch.outOfScope, 'Out of scope', c.taskTextChars));
  if (patch.accept !== undefined) contract = setSection(contract, 'Acceptance', list(patch.accept, 'acceptance', c).map((a) => `- ${a.replace(/^[-*]\s+/, '')}`).join('\n'));
  if (patch.writes !== undefined) {
    const next = validWrites(patch.writes, c);
    const set = setWrites(root, dir, contract, fields, next);
    const before = new Set(set.old.map((o) => norm(o)));
    protectedPaths = protectedWrites(root, next.filter((n) => !before.has(n)), c, opts.limitChars);
    if (protectedPaths.length && !opts.confirmProtected) throw new HttpError(`These paths are protected and need your confirmation: ${protectedPaths.join(', ')}.`, 409, 'task-protected');
    contract = set.contract; json = set.json; writes = { old: set.old, next };
  }
  const staged = [stage(contractFile, contract)];
  try { if (json !== null) staged.push(stage(target(root, dir, FILES.json), json)); } catch (e) { staged.forEach((s) => s.discard()); throw e; }
  commitAll(staged);
  return { fields: Object.keys(patch), writes, protectedPaths };
}

// A labelled copy for the kit's worker to read; the owner's words are kept in ERZA, and this copy is never read back.
export function mirrorInstructions(root: string, ref: string, body: string): boolean {
  try {
    const { dir } = locate(root, ref);
    const file = target(root, dir, FILES.prompt);
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${ref}\n`;
    const text = body ? `Written by ERZA from the owner's instructions. This is a copy; an agent editing it changes nothing ERZA acts on.\n\n${body}` : '';
    commitAll([stage(file, setSection(old, INSTRUCTIONS_COPY_HEADING, text))]);
    return true;
  } catch { return false; }
}
