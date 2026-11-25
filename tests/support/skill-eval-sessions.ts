// A skill-routing eval built from ERZA's own session history, so each new week of sessions is a fresh held-out set.
// node tests/support/skill-eval-sessions.ts --data <COPY of ERZA's data folder> --catalog <catalog.json> [--week 2026-W46] [--cut "Rules for this task:"] [--write scenarios.json]
// Reads <data>/sessions/*.json only, and refuses the live data folder: copy sessions/ somewhere first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { type SessionEvent, type SessionRecord, skillOpenedAt } from '../../contracts/api.ts';
import { evaluate, type Scenario } from './skill-eval.ts';

export type SkipReason = 'command' | 'noTask' | 'noSignal';
export interface Candidate { scenario: Scenario; week: string; offered: string[] }

const ARABIC_SHARE = 0.6;

export function languageOf(text: string, arabicShare = ARABIC_SHARE): Scenario['language'] {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  const arabic = letters.filter((c) => /\p{Script=Arabic}/u.test(c)).length;
  if (!arabic) return 'en';
  return arabic / letters.length >= arabicShare ? 'ar' : 'mixed';
}

// ISO 8601 week of a UTC date, as 2026-W46.
export function isoWeek(iso: string): string {
  const d = new Date(iso);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const jan1 = Date.UTC(d.getUTCFullYear(), 0, 1);
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d.getTime() - jan1) / 86_400_000 + 1) / 7)).padStart(2, '0')}`;
}

const folderOf = (skillPath: string) => skillPath.replace(/\\/g, '/').split('/').slice(-2, -1)[0] ?? '';

// The skills the agent opened: those the person gave the session whose SKILL.md or folder a tool call touched, and
// Claude's own Skill tool by the name it was called with (a plugin's plugin:folder reduced to its folder).
export function usedSkills(r: Pick<SessionRecord, 'capabilities' | 'events'>): string[] {
  const given = r.capabilities?.skills ?? [];
  const byFolder = new Map(given.filter((s) => s.path).map((s) => [folderOf(s.path!).toLowerCase(), s.name]));
  const used = new Set(given.filter((s) => s.path && skillOpenedAt(r.events, s.path)).map((s) => s.name));
  for (const e of r.events as SessionEvent[]) {
    if (e.kind !== 'tool' || e.phase !== 'call' || e.name !== 'Skill') continue;
    const named = (/"skill"\s*:\s*"([^"]+)"/.exec(e.summary)?.[1] ?? e.summary).trim().split(':').pop()!;
    if (named) used.add(byFolder.get(named.toLowerCase()) ?? named);
  }
  return [...used];
}

// The task is the first prompt of the first turn. A prompt that is a slash command names its skill itself, so it
// says nothing about routing. A session that was given no skills and opened none has no signal either way.
export function sessionCandidate(r: SessionRecord, cut: string | null = null): Candidate | SkipReason {
  const prompt = r.events.find((e) => e.kind === 'prompt');
  let task = prompt && prompt.kind === 'prompt' ? prompt.text.trim() : '';
  if (cut && task.includes(cut)) task = task.slice(0, task.indexOf(cut)).trim();
  if (!task) return 'noTask';
  if (task.startsWith('/')) return 'command';
  const offered = (r.capabilities?.skills ?? []).map((s) => s.name);
  const used = usedSkills(r);
  if (!used.length && !offered.length) return 'noSignal';
  return {
    scenario: { id: r.id.slice(0, 8), language: languageOf(task), task, stage: null, skills: { required: used, acceptable: offered.filter((n) => !used.includes(n)), none: !used.length, distractors: [] } },
    week: isoWeek(r.createdAt),
    offered,
  };
}

export function sessionsFrom(dataCopy: string, cut: string | null = null): { byWeek: Map<string, Scenario[]>; skipped: Record<SkipReason, number>; sessions: number } {
  const dir = path.join(dataCopy, 'sessions');
  const byWeek = new Map<string, Scenario[]>();
  const skipped: Record<SkipReason, number> = { command: 0, noTask: 0, noSignal: 0 };
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const c = sessionCandidate(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as SessionRecord, cut);
    if (typeof c === 'string') { skipped[c]++; continue; }
    byWeek.set(c.week, [...(byWeek.get(c.week) ?? []), c.scenario]);
  }
  return { byWeek, skipped, sessions: files.length };
}

function refuseLive(dataCopy: string): void {
  const live = [process.env.ACC_DATA_DIR, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agent-command-center'), path.join(os.homedir(), '.agent-command-center')].filter((p): p is string => !!p);
  const given = path.resolve(dataCopy).toLowerCase();
  if (live.some((p) => path.resolve(p).toLowerCase() === given)) throw new Error('that is ERZA\'s live data folder; pass a copy of its sessions/ folder');
}

// Scenarios whose required skills the catalog does not hold cannot be answered, so they are left out and counted.
export function inCatalog(scenarios: Scenario[], catalogNames: Set<string>): { kept: Scenario[]; dropped: number } {
  const kept = scenarios.filter((s) => s.skills.required.every((n) => catalogNames.has(n)));
  return { kept: kept.map((s) => ({ ...s, skills: { ...s.skills, acceptable: s.skills.acceptable.filter((n) => catalogNames.has(n)) } })), dropped: scenarios.length - kept.length };
}

function evaluateWeek(label: string, catalog: string, scenarios: Scenario[], names: Set<string>): string[] {
  const { kept, dropped } = inCatalog(scenarios, names);
  const withSkill = kept.filter((s) => s.skills.required.length).length;
  const head = `== ${label}: ${scenarios.length} sessions, ${kept.length} scored (${withSkill} with an opened skill, ${kept.length - withSkill} where none was opened), ${dropped} dropped for skills outside the catalog`;
  if (!kept.length) return [head];
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-skill-sessions-')), 'scenarios.json');
  fs.writeFileSync(tmp, JSON.stringify(kept));
  try { return [head, ...evaluate(catalog, tmp).filter((l) => l.startsWith('--') || / all +n=/.test(l))]; } finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const { values } = parseArgs({ options: { data: { type: 'string' }, catalog: { type: 'string' }, week: { type: 'string' }, cut: { type: 'string' }, write: { type: 'string' } } });
  if (!values.data || !values.catalog) throw new Error('usage: node tests/support/skill-eval-sessions.ts --data <copy of ERZA data folder> --catalog <catalog.json> [--week 2026-W46] [--cut "text that starts boilerplate"] [--write scenarios.json]');
  refuseLive(values.data);
  const { byWeek, skipped, sessions } = sessionsFrom(values.data, values.cut ?? null);
  const raw = JSON.parse(fs.readFileSync(values.catalog, 'utf8')) as { name: string }[] | { skills: { name: string }[] };
  const names = new Set((Array.isArray(raw) ? raw : raw.skills).map((k) => k.name));
  const weeks = [...byWeek.keys()].sort();
  console.log(`${sessions} sessions in ${weeks.length} week(s); left out: ${skipped.command} slash commands, ${skipped.noTask} without a task, ${skipped.noSignal} with no skills given and none opened`);
  if (values.write) fs.writeFileSync(values.write, JSON.stringify([...byWeek.values()].flat(), null, 2));
  const fresh = weeks.at(-1);
  for (const w of values.week ? [values.week] : weeks) console.log(`\n${evaluateWeek(`${w}${w === fresh && !values.week ? ' (newest week: the fresh held-out set)' : ''}`, values.catalog, byWeek.get(w) ?? [], names).join('\n')}`);
}
