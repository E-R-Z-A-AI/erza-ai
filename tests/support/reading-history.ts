import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditRow, SessionEvent, SessionEventBody, SessionRecord, SessionStatus, TrialMark, TrialReading } from '../../contracts/api.ts';
import { rowHash } from '../../server/src/features/audit/log.ts';
import type { Config } from '../../server/src/shared/config.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// What happened next, as ERZA would record it; truth is the reading these facts should give.
type Pattern = 'clean' | 'undone' | 'redone' | 'follow-up' | 'work-left' | 'failed' | 'cancelled';
interface Spec { pattern: Pattern; title: string; reply?: string; mark?: TrialMark }
export interface SeededReading { id: string; title: string; pattern: Pattern; truth: TrialReading; mark: TrialMark | null }

const TRUTH: Record<Pattern, TrialReading> = { clean: 'useful', undone: 'wasted', redone: 'wasted', 'follow-up': 'mixed', 'work-left': 'mixed', failed: 'wasted', cancelled: 'mixed' };

const SPECS: Spec[] = [
  { pattern: 'clean', title: 'Rename the order status enum to order state', mark: 'useful' },
  { pattern: 'clean', title: 'Add an index on orders created at', mark: 'useful' },
  { pattern: 'clean', title: 'Write tests for the cart total with discounts', mark: 'useful' },
  { pattern: 'clean', title: 'Move the payment constants into config', mark: 'useful' },
  { pattern: 'clean', title: 'راجع رسائل الخطأ في صفحة الدفع وحسّن صياغتها', mark: 'useful' },
  { pattern: 'clean', title: 'Fix the off by one in pagination', mark: 'wasted' },
  { pattern: 'clean', title: 'Split the checkout controller into handlers', mark: 'useful' },
  { pattern: 'clean', title: 'Bump the vitest version and fix warnings' },
  { pattern: 'undone', title: 'Replace the retry helper with the new client', mark: 'wasted' },
  { pattern: 'undone', title: 'Inline the order mapper into the route', mark: 'wasted' },
  { pattern: 'undone', title: 'Convert the order model to classes' },
  { pattern: 'redone', title: 'Add retry with backoff to the payment client', mark: 'wasted' },
  { pattern: 'redone', title: 'Make the invoice PDF use the new logo' },
  { pattern: 'follow-up', title: 'Rename the checkout events to past tense', mark: 'partly' },
  { pattern: 'follow-up', title: 'Tidy the router imports and exports', mark: 'partly' },
  { pattern: 'follow-up', title: 'Explain how the approval policy works', mark: 'useful' },
  { pattern: 'work-left', title: 'Update the dependency versions in package json', reply: 'Bumped nine packages. I did not run the tests because the lockfile needs a fresh install.', mark: 'partly' },
  { pattern: 'work-left', title: 'Draft the migration for the orders table', reply: 'The migration is drafted in db/migrations. Rollback is left to do.' },
  { pattern: 'failed', title: 'Find why the build is slow on CI', mark: 'wasted' },
  { pattern: 'failed', title: 'Profile the search endpoint under load' },
  { pattern: 'cancelled', title: 'Review the open pull request on refunds', mark: 'partly' },
];

interface Draft { t: number; seq: number; turn: number; events: SessionEvent[] }
const push = (d: Draft, body: SessionEventBody, gapMs: number) => { d.t += gapMs; d.events.push({ ...body, seq: ++d.seq, at: new Date(d.t).toISOString(), turn: d.turn } as SessionEvent); };

function turnOf(d: Draft, prompt: string, reply: string, end: SessionStatus, checked: boolean) {
  push(d, { kind: 'status', status: d.turn === 1 ? 'starting' : 'running' }, 0);
  push(d, { kind: 'prompt', text: prompt }, 400);
  push(d, { kind: 'tool', phase: 'call', toolId: `e${d.seq}`, name: 'Edit', summary: 'src/orders.ts', paths: ['src/orders.ts'] }, 40_000);
  push(d, { kind: 'tool', phase: 'result', toolId: `e${d.seq - 1}`, name: 'Edit', summary: '', paths: ['src/orders.ts'] }, 900);
  if (checked) {
    push(d, { kind: 'tool', phase: 'call', toolId: `c${d.seq}`, name: 'Bash', summary: 'npm test' }, 20_000);
    push(d, { kind: 'tool', phase: 'result', toolId: `c${d.seq - 1}`, name: 'Bash', summary: '' }, 9_000);
  }
  push(d, { kind: 'result', ok: end !== 'failed', subtype: 'success', text: reply, costUsd: 0.12, usage: { input_tokens: 9000, cached_input_tokens: 6000, output_tokens: 800 } }, 5_000);
  if (end === 'failed') push(d, { kind: 'error', message: 'The runtime stopped with an error.' }, 200);
  push(d, { kind: 'status', status: end }, 300);
}

function session(project: { id: string; name: string; path: string }, start: number, title: string, turns: { prompt: string; reply: string; gap?: number }[], end: SessionStatus, checked = true): SessionRecord {
  const d: Draft = { t: start, seq: 0, turn: 0, events: [] };
  turns.forEach((t, i) => { d.turn = i + 1; if (t.gap) d.t += t.gap; turnOf(d, t.prompt, t.reply, i === turns.length - 1 ? end : 'completed', checked); });
  return {
    id: randomUUID(), provider: 'claude', projectId: project.id, projectName: project.name, root: project.path, title, status: end,
    createdAt: d.events[0].at, updatedAt: d.events.at(-1)!.at, providerSessionId: randomUUID(), model: 'claude-sonnet-4-5', mode: 'default', turn: turns.length, droppedEvents: 0, events: d.events,
  };
}

// Sessions over the last days with known outcomes and some marks, plus the restore points and going back they need.
export function seedReadings(config: Config, project: { id: string; name: string; path: string }, now: number, save: (s: SessionRecord) => void): SeededReading[] {
  const audit: Omit<AuditRow, 'hash' | 'prevHash' | 'seq'>[] = [];
  const points: object[] = [];
  const marks: Record<string, { mark: TrialMark; note: null; at: string }> = {};
  const out: SeededReading[] = [];
  SPECS.forEach((spec, i) => {
    const start = now - (12 - i * 0.5) * DAY;
    const reply = spec.reply ?? 'Done: the change is in and npm test passes.';
    const turns = spec.pattern === 'follow-up'
      ? [{ prompt: spec.title, reply }, { prompt: 'No, keep the old names for the public ones.', reply: 'Kept the public names; npm test passes.', gap: 39_300 }]
      : [{ prompt: spec.title, reply }];
    const end: SessionStatus = spec.pattern === 'failed' ? 'failed' : spec.pattern === 'cancelled' ? 'cancelled' : 'completed';
    const s = session(project, start, spec.title, turns, end);
    save(s);
    const ended = Date.parse(s.updatedAt);
    if (spec.pattern === 'undone') {
      const id = randomUUID().replace(/-/g, '');
      points.push({ id, projectId: project.id, at: new Date(start - 1000).toISOString(), kind: 'turn', turns: [{ sessionId: s.id, title: s.title, turn: 1 }], tree: id });
      audit.push({ at: new Date(ended + 9 * MIN).toISOString(), actor: 'person', area: 'restore', action: 'went back', projectId: project.id, detail: `restore point ${id.slice(0, 12)}: 1 of 1 file put back (0 removed); undo with ${id.slice(0, 12)}`, outcome: 'restored' });
    }
    if (spec.pattern === 'redone') save(session(project, ended + 25 * MIN, `${spec.title} again`, [{ prompt: spec.title, reply: 'Done: the change is in and npm test passes.' }], 'completed'));
    if (spec.mark) marks[s.id] = { mark: spec.mark, note: null, at: new Date(ended + 60 * MIN).toISOString() };
    out.push({ id: s.id, title: s.title, pattern: spec.pattern, truth: TRUTH[spec.pattern], mark: spec.mark ?? null });
  });

  let prev = '0'.repeat(64);
  const rows = audit.sort((a, z) => a.at.localeCompare(z.at)).map((r, i) => {
    const body = { seq: i + 1, ...r, prevHash: prev };
    const hash = rowHash(body);
    prev = hash;
    return { ...body, hash };
  });
  fs.writeFileSync(config.auditFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(`${config.auditFile}.head`, JSON.stringify({ seq: rows.length, hash: prev }));
  fs.mkdirSync(config.restoreDir, { recursive: true });
  fs.writeFileSync(path.join(config.restoreDir, 'points.json'), JSON.stringify({ points, skipped: {}, sinceGc: 0 }));
  fs.writeFileSync(path.join(config.dataDir, 'trial-marks.json'), JSON.stringify(marks));
  return out;
}
