import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MemoryProposal, ScheduleOutcome, ScheduleRun, SessionEvent, SessionEventBody, SessionRecord, SessionStatus } from '../../contracts/api.ts';
import { ProjectRegistry } from '../../server/src/features/projects/index.ts';
import { SkillLibrary } from '../../server/src/features/skills/library.ts';
import { Workspaces } from '../../server/src/features/workspace/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from './app.ts';
import { writeSkill } from './library.ts';
import { seedReadings, type SeededReading } from './reading-history.ts';

// A believable stretch of use: sessions on three runtimes with approvals, evidence, usage and cost where the runtime
// reports it, scheduled runs, memory and skills. Deterministic for a given seed, so screenshots and tests agree.
// readings: add sessions with known outcomes for the Field trial's own reading, with marks, restore points and going back.
export interface HistoryOptions { now?: Date; days?: number; perDay?: number; seed?: number; readings?: boolean }
export interface SeededHistory { dataDir: string; skillRoot: string; projects: { id: string; name: string }[]; sessions: number; env: Record<string, string>; readings: SeededReading[] }

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
    // Long-tailed, as waits and session lengths are.
    tail: (median: number) => median * Math.exp((next() + next() + next() - 1.5) * 1.6),
  };
}
type Rng = ReturnType<typeof rng>;

const AGENTS = [
  { provider: 'claude', model: 'claude-opus-4-1', weight: 0.34, cost: 0.000018 },
  { provider: 'claude', model: 'claude-sonnet-4-5', weight: 0.33, cost: 0.000006 },
  { provider: 'codex', model: 'gpt-5-codex', weight: 0.26, cost: null },
  { provider: 'acp', model: null, weight: 0.07, cost: null },
] as const;

const COMMANDS = ['npm test', 'npm run typecheck', 'git status', 'git diff --stat', 'npx vitest run tests/unit', 'pwsh -File .claude/scripts/workflow/workflow.ps1 verify', 'git push origin HEAD', 'npm install', 'rm -rf dist', 'docker compose up -d'];
const ASKED = ['git push origin HEAD', 'npm install', 'rm -rf dist', 'docker compose up -d', 'npm run build', 'git push origin HEAD', 'npm install'];
const FILES = ['src/app.ts', 'src/routes/orders.ts', 'web/src/App.tsx', 'README.md', 'docs/guide.md', 'tests/orders.test.ts', 'package.json'];
const TITLES = ['Fix the flaky checkout test', 'Add retry to the payment client', 'Write the release notes', 'Tidy the router', 'Summarise yesterday’s meeting', 'لخّص تقرير المبيعات الشهري', 'Rename the order status enum', 'Draft the weekly update', 'Find why the build is slow', 'Review the open pull request'];

function pickAgent(r: Rng) {
  let x = r.next();
  for (const a of AGENTS) { x -= a.weight; if (x <= 0) return a; }
  return AGENTS[0];
}

function outcome(r: Rng, unattended: boolean): SessionStatus {
  const x = r.next();
  if (unattended) return x < 0.72 ? 'completed' : x < 0.86 ? 'limited' : 'failed';
  return x < 0.79 ? 'completed' : x < 0.88 ? 'failed' : x < 0.95 ? 'cancelled' : 'interrupted';
}

interface Draft { r: Rng; t: number; seq: number; turn: number; events: SessionEvent[] }
const push = (d: Draft, body: SessionEventBody, gapMs: number) => { d.t += gapMs; d.events.push({ ...body, seq: ++d.seq, at: new Date(d.t).toISOString(), turn: d.turn } as SessionEvent); };

function turn(d: Draft, agent: (typeof AGENTS)[number], o: { software: boolean; unattended: boolean; end: SessionStatus; last: boolean; checks: boolean; skill: string | null; approvalTimeoutMs: number }) {
  const { r } = d;
  push(d, { kind: 'status', status: d.turn === 1 ? 'starting' : 'running' }, 0);
  if (d.turn === 1) push(d, { kind: 'init', providerSessionId: randomUUID(), ...(agent.model ? { model: agent.model } : {}) }, 1200);
  push(d, { kind: 'prompt', text: 'seeded prompt' }, 300);
  if (o.skill) push(d, { kind: 'tool', phase: 'call', toolId: `s${d.seq}`, name: 'Read', summary: `skills/${o.skill}/SKILL.md`, paths: [`skills/${o.skill}/SKILL.md`] }, 2000);
  const steps = r.int(2, 9);
  let lastCommandFailed = false;
  for (let i = 0; i < steps; i++) {
    const id = `t${d.seq}`;
    if (o.software && r.chance(0.45)) {
      const file = r.pick(FILES);
      push(d, { kind: 'tool', phase: 'call', toolId: id, name: 'Edit', summary: file, paths: [file] }, r.tail(25_000));
      push(d, { kind: 'tool', phase: 'result', toolId: id, name: 'Edit', summary: '', paths: [file] }, 800);
      continue;
    }
    const ask = !o.unattended && agent.provider === 'claude' && r.chance(0.32);
    const command = ask ? r.pick(ASKED) : o.checks && i === steps - 1 ? 'npm test' : r.pick(COMMANDS);
    push(d, { kind: 'tool', phase: 'call', toolId: id, name: 'Bash', summary: command }, r.tail(20_000));
    if (ask || (o.unattended && r.chance(0.15))) {
      const approvalId = randomUUID();
      const how = o.unattended ? 'unattended' : r.pick(['person', 'person', 'person', 'person', 'policy', 'rule', 'rule', 'timeout'] as const);
      if (how === 'person' || how === 'timeout') {
        push(d, { kind: 'approval', approvalId, tool: 'Bash', summary: command, state: 'pending', tier: 'shell' }, 200);
        const wait = how === 'timeout' ? o.approvalTimeoutMs : Math.min(r.tail(45_000), o.approvalTimeoutMs - 1000);
        const allow = how === 'person' && r.chance(0.82);
        push(d, { kind: 'approval', approvalId, tool: 'Bash', summary: command, state: how === 'timeout' ? 'expired' : allow ? 'allowed' : 'denied', reason: how === 'timeout' ? 'No answer in time' : allow ? 'Allowed' : 'Denied', tier: 'shell' }, wait);
        if (!allow) continue;
      } else {
        const allow = how !== 'unattended';
        push(d, { kind: 'approval', approvalId, tool: 'Bash', summary: command, state: allow ? 'allowed' : 'denied', reason: allow ? 'Allowed by the project' : 'Nobody is there to ask', tier: 'shell', decidedBy: how }, 50);
        if (!allow) continue;
      }
    }
    lastCommandFailed = r.chance(command === 'npm test' ? 0.22 : 0.06);
    push(d, { kind: 'tool', phase: 'result', toolId: id, name: 'Bash', summary: '', isError: lastCommandFailed }, r.tail(9_000));
  }
  push(d, { kind: 'text', text: 'seeded answer' }, r.tail(8_000));
  const fresh = Math.round(r.tail(18_000));
  const cached = agent.provider === 'acp' ? 0 : Math.round(fresh * (1.5 + r.next() * 5));
  const output = Math.round(r.tail(3_500));
  const usage = agent.provider === 'acp' ? undefined : { input_tokens: fresh + cached, output_tokens: output, ...(cached ? { cached_input_tokens: cached } : {}) };
  const costUsd = agent.cost === null ? undefined : Math.round((fresh * agent.cost * 3 + cached * agent.cost * 0.3 + output * agent.cost * 15) * 1e4) / 1e4;
  const limited = o.last && o.end === 'limited';
  push(d, { kind: 'result', ok: !limited && !(o.last && o.end === 'failed'), subtype: limited ? 'error_max_turns' : 'success', turns: steps, ...(costUsd !== undefined ? { costUsd } : {}), durationMs: Math.round(d.t - Date.parse(d.events[0].at)), ...(usage ? { usage } : {}), ...(limited ? { limit: 'turns' as const } : {}) }, 1500);
  void lastCommandFailed;
  const status: SessionStatus = o.last ? o.end : 'completed';
  if (status === 'failed') push(d, { kind: 'error', message: 'The runtime stopped with an error.' }, 200);
  push(d, { kind: 'status', status, ...(status === 'cancelled' ? { stop: 'confirmed' as const } : {}) }, 300);
}

function makeSession(r: Rng, start: number, project: { id: string; name: string; path: string; software: boolean }, o: { unattended?: boolean; scheduleId?: string; title?: string; skill: string | null; skillRef?: { id: string; name: string; path: string } | null; approvalTimeoutMs: number; end?: SessionStatus }): SessionRecord {
  const agent = o.unattended ? AGENTS[1] : pickAgent(r);
  const end = o.end ?? outcome(r, !!o.unattended);
  const turns = end === 'interrupted' || o.unattended ? 1 : r.chance(0.3) ? r.int(2, 4) : 1;
  const d: Draft = { r, t: start, seq: 0, turn: 0, events: [] };
  const checks = r.chance(0.6);
  for (let i = 1; i <= turns; i++) {
    d.turn = i;
    turn(d, agent, { software: project.software, unattended: !!o.unattended, end, last: i === turns, checks, skill: i === 1 ? o.skill : null, approvalTimeoutMs: o.approvalTimeoutMs });
    if (i < turns) d.t += r.tail(25 * MIN);
  }
  return {
    id: randomUUID(), provider: agent.provider, projectId: project.id, projectName: project.name, root: project.path,
    title: o.title ?? r.pick(TITLES), status: end, createdAt: d.events[0].at, updatedAt: d.events.at(-1)!.at,
    providerSessionId: randomUUID(), model: agent.model, mode: 'default', turn: turns, droppedEvents: 0,
    ...(o.skillRef ? { capabilities: { context: true, skills: [o.skillRef], mcp: [], mcpSkipped: null } } : {}),
    ...(o.unattended ? { unattended: true, scheduleId: o.scheduleId } : {}),
    events: d.events,
  };
}

function gitInit(dir: string) {
  try { execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' }); } catch { fs.mkdirSync(path.join(dir, '.git'), { recursive: true }); }
}

export function seedDashboardHistory(dataDir: string, options: HistoryOptions = {}): SeededHistory {
  const now = options.now ?? new Date();
  const days = options.days ?? 45;
  const perDay = options.perDay ?? 7;
  const r = rng(options.seed ?? 7);
  const skillRoot = path.join(dataDir, 'seed-skills');
  const env = { ...isolatedEnv(dataDir), ACC_SKILL_ROOTS: skillRoot };
  const config = loadConfig(env);
  const store = new Store(config.dataDir);
  const workspaces = new Workspaces(store);
  const registry = new ProjectRegistry(store, workspaces, config);

  for (const [folder, description] of [['release-notes', 'Write release notes from merged changes.'], ['code-review', 'Review a pull request for correctness first.'], ['meeting-notes', 'تلخيص الاجتماعات: decisions and action items.'], ['weekly-update', 'Draft the weekly update.'], ['dependency-audit', 'Check dependencies for known problems.']]) {
    writeSkill(skillRoot, folder, { name: folder, description });
  }
  const library = new SkillLibrary(config, () => registry.list(), () => []);
  const skills = library.all();
  const skill = (name: string) => skills.find((s) => s.name === name)!;

  const home = path.join(config.projectsHome, 'seed-projects');
  const specs = [
    { folder: 'checkout-service', name: 'checkout-service', software: true, description: 'The order and payment API.', weight: 0.42, skills: ['code-review', 'release-notes', 'dependency-audit'] },
    { folder: 'erza-web', name: 'erza-web', software: true, description: 'The web app.', weight: 0.3, skills: ['code-review'] },
    { folder: 'notes', name: 'Notes', software: false, description: 'Meeting notes and weekly updates.', weight: 0.18, skills: ['meeting-notes', 'weekly-update'] },
    { folder: 'reports-ar', name: 'تقارير المبيعات', software: false, description: 'التقارير الشهرية.', weight: 0.1, skills: [] },
  ];
  const projects = specs.map((s) => {
    const dir = path.join(home, s.folder);
    fs.mkdirSync(dir, { recursive: true });
    if (s.software) gitInit(dir);
    const p = registry.add(dir, { name: s.name, description: s.description, kind: s.software ? 'software' : 'general' });
    for (const name of s.skills) registry.setEnabled(p.id, 'enabledSkills', skill(name).id, true);
    return { ...s, id: p.id, path: p.path };
  });
  const byWeight = () => { let x = r.next(); for (const p of projects) { x -= p.weight; if (x <= 0) return p; } return projects[0]; };

  const sessionsDir = path.join(config.dataDir, 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  let count = 0;
  const save = (s: SessionRecord) => { fs.writeFileSync(path.join(sessionsDir, `${s.id}.json`), JSON.stringify(s)); count++; return s; };
  const dayStart = (offset: number) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset); return d.getTime(); };

  for (let offset = days - 1; offset >= 0; offset--) {
    const start = dayStart(offset);
    const weekday = new Date(start).getDay();
    const weekend = weekday === 0 || weekday === 6;
    const ramp = Math.min(1, 0.35 + (days - offset) / days);
    const n = Math.round((weekend ? perDay * 0.25 : perDay) * ramp * (0.6 + r.next() * 0.8));
    for (let i = 0; i < n; i++) {
      const at = start + (8.5 + r.next() * 10) * HOUR;
      if (at > now.getTime() - 20 * MIN) continue;
      const p = byWeight();
      const name = p.skills.length && r.chance(0.4) ? r.pick(p.skills) : null;
      const ref = p.skills.length ? { id: skill(p.skills[0]).id, name: skill(name ?? p.skills[0]).name, path: skill(name ?? p.skills[0]).path } : null;
      save(makeSession(r, at, p, { skill: name, skillRef: name ? { ...ref!, id: skill(name).id } : ref, approvalTimeoutMs: config.approvalTimeoutMs }));
    }
  }

  const readings = options.readings ? seedReadings(config, projects[0], now.getTime(), save) : [];

  // One session running and one waiting on an approval, so the live strip has something to say.
  const live = projects[0];
  const running = makeSession(r, now.getTime() - 6 * MIN, live, { skill: null, approvalTimeoutMs: config.approvalTimeoutMs, end: 'completed' });
  running.events = running.events.filter((e) => Date.parse(e.at) <= now.getTime() - 30_000 && e.kind !== 'result' && !(e.kind === 'status' && e.status === 'completed'));
  running.status = 'running';
  running.updatedAt = running.events.at(-1)!.at;
  save(running);

  const schedules = [
    { title: 'Morning brief', project: projects[2], at: '08:30', fail: 0.05, enabled: true, disabledReason: undefined as string | undefined },
    { title: 'Nightly dependency check', project: projects[0], at: '02:00', fail: 0.25, enabled: true, disabledReason: undefined },
    { title: 'Weekly kit report', project: projects[1], at: '18:00', fail: 0.7, enabled: false, disabledReason: '3 runs failed in a row. The last one said: the kit report could not be read.' },
  ].map((s) => {
    const id = randomUUID();
    const runs: ScheduleRun[] = [];
    const every = s.title.startsWith('Weekly') ? 7 : 1;
    for (let offset = Math.min(days, 30) - 1; offset >= 0; offset -= every) {
      const [h, m] = s.at.split(':').map(Number);
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, h, m).getTime();
      if (at > now.getTime()) continue;
      const missed = r.chance(0.06);
      const status: SessionStatus = r.chance(s.fail) ? 'failed' : r.chance(0.1) ? 'limited' : 'completed';
      const session = missed ? null : save(makeSession(r, at, s.project, { unattended: true, scheduleId: id, title: s.title, skill: null, approvalTimeoutMs: config.approvalTimeoutMs, end: status }));
      const outcomeOf: ScheduleOutcome = missed ? 'missed' : status === 'completed' ? 'passed' : status === 'limited' ? 'limited' : 'failed';
      runs.unshift({ scheduleId: id, sessionId: session?.id ?? null, startedAt: new Date(at).toISOString(), endedAt: session?.updatedAt ?? new Date(at).toISOString(), outcome: outcomeOf, summary: missed ? 'A run was missed while the app was not running.' : 'seeded run' });
    }
    return {
      id, projectId: s.project.id, title: s.title, prompt: 'seeded prompt', providerId: 'claude', mode: 'default', cadence: every === 7 ? { kind: 'daily', at: s.at, days: [5] } : { kind: 'daily', at: s.at },
      enabled: s.enabled, createdAt: new Date(now.getTime() - days * DAY).toISOString(), consecutiveFailures: s.disabledReason ? 3 : 0, ...(s.disabledReason ? { disabledReason: s.disabledReason } : {}),
      connections: [], trust: runs[0]?.sessionId ? { at: runs.at(-1)!.startedAt, sessionId: runs.at(-1)!.sessionId! } : null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      lastDueAt: runs[0]?.startedAt ?? null, active: null, runs: runs.slice(0, config.scheduleRunHistory), retry: null,
    };
  });
  store.writeJson('schedules.json', { schedules });

  const memoryDir = config.memoryDir;
  fs.mkdirSync(path.join(memoryDir, 'entries'), { recursive: true });
  fs.writeFileSync(path.join(memoryDir, 'identity.md'), 'I lead a small team. I write in Arabic and English; keep answers short.\n');
  const facts = ['Use pnpm in checkout-service', 'Release notes go in docs/releases', 'The staging database is read-only', 'نفضّل الردود القصيرة', 'Tests run with vitest', 'Never push to main directly', 'Weekly update is due Thursday'];
  for (let i = 0; i < Math.round(days * 0.8); i++) {
    const at = new Date(now.getTime() - Math.pow(r.next(), 0.7) * days * DAY).toISOString();
    const id = `${at.slice(0, 10)}-${randomUUID().slice(0, 8)}`;
    const p = r.chance(0.6) ? r.pick(projects).id : null;
    fs.writeFileSync(path.join(memoryDir, 'entries', `${id}.md`), `---\nkind: ${r.pick(['fact', 'decision', 'preference', 'lesson'])}\n${p ? `project: ${p}\n` : ''}created: ${at}\n---\n${r.pick(facts)} (${i + 1})\n`);
  }
  const proposals: MemoryProposal[] = [0, 1, 2].map((i) => ({ id: randomUUID(), kind: 'fact', text: ['The payment client retries 3 times', 'Docs are written in British English', 'Reports are due on the 1st'][i], projectId: projects[i].id, sessionId: randomUUID(), sessionTitle: TITLES[i], source: 'rule', confidence: 0.8, createdAt: new Date(now.getTime() - i * HOUR).toISOString() }));
  fs.writeFileSync(path.join(memoryDir, 'proposed.json'), JSON.stringify(proposals));

  return { dataDir: config.dataDir, skillRoot, projects: projects.map((p) => ({ id: p.id, name: p.name })), sessions: count, env, readings };
}
