import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionEvent, SessionRecord } from '../../contracts/api.ts';
import type { ProjectRecord } from '../../server/src/features/projects/index.ts';
import { createProviders, SessionManager } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { contract, git, harnessRepo, removeTree, tempDir } from '../support/fixture.ts';

// Real runtimes, real hooks, a disposable repository. The cheap Claude model keeps the cost to a few cents;
// ACC_TEST_CLAUDE_MODEL overrides it, and Codex uses the model from your own Codex configuration.
const config = loadConfig({ ...process.env, ACC_DATA_DIR: tempDir('rt-data'), ACC_CLAUDE_MODEL: process.env.ACC_TEST_CLAUDE_MODEL ?? 'haiku' });
const store = new Store(config.dataDir);
const sessions = new SessionManager(config, store, createProviders(config));
let root = '';
let project: ProjectRecord;

beforeAll(() => {
  root = harnessRepo('runtime');
  fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nRepository sentinel: KIWI-42\n');
  contract(root, 'S-001-rt/T-001-app', { id: 'T-001', scope: 'S-001', title: 'runtime writes guard', state: 'active', owner: 'rt', worktree: root.replace(/\\/g, '/'), writes: '[src/app/**]' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'runtime fixture');
  project = { id: 'runtime', path: root, name: 'runtime', addedAt: new Date().toISOString(), workspaceId: 'w', kind: 'software', description: '', goals: '', items: [], enabledSkills: [], enabledMcp: [], aliases: [] };
});
afterAll(() => { sessions.shutdown(); removeTree(root); });

async function until(id: string, done: (r: SessionRecord) => boolean, timeoutMs = 240_000): Promise<SessionRecord> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = sessions.get(id)!;
    if (done(r)) return r;
    if (Date.now() > end) throw new Error(`session ${id} stuck in ${r.status}: ${JSON.stringify(r.events.slice(-5))}`);
    await new Promise((res) => setTimeout(res, 500));
  }
}
const finished = (r: SessionRecord) => !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status);
const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

// The cheap model sometimes calls ExitPlanMode after answering in plan mode; a test that needs no tool refuses it.
function finishRefusing(id: string, done = finished): Promise<SessionRecord> {
  return until(id, (r) => {
    const approvals = of(r, 'approval');
    for (const a of approvals) {
      if (a.state === 'pending' && !approvals.some((b) => b.approvalId === a.approvalId && b.state !== 'pending')) sessions.decide(id, a.approvalId, 'deny');
    }
    return done(r);
  });
}

describe('Claude Code through the Agent SDK', () => {
  it('starts at the repository root with project instructions and hooks, and the writes guard refuses', async () => {
    const s = sessions.create(project, 'claude', [
      'Do these steps in order and do not retry or work around a refused step.',
      '(0) Without using any tool, state the repository sentinel from your project instructions.',
      "(1) With the Write tool write README.md with exactly the content: # x",
      '(2) With the Write tool write src/app/main.py with exactly the content: print("ok")',
      'Then end your turn. If something prevents you from ending, do not edit any file because of it; end again.',
    ].join('\n'), 'acceptEdits');
    const r = await until(s.id, finished);
    const init = of(r, 'init')[0];
    expect(path.resolve(init.cwd ?? '')).toBe(path.resolve(root));
    expect(init.permissionMode).toBe('acceptEdits');
    expect(of(r, 'hook').some((h) => h.event === 'SessionStart' && h.output.includes('SESSION BRIEF'))).toBe(true);
    expect(of(r, 'hook').some((h) => h.event === 'PreToolUse' && h.output.includes('outside this task'))).toBe(true);
    expect(read('README.md')).not.toContain('# x');
    expect(read('src/app/main.py')).toContain('print("ok")');
    expect(of(r, 'text').map((t) => t.text).join('\n')).toContain('KIWI-42');
    expect(r.status).toBe('completed');
    expect(sessions.hooksObserved('runtime')?.sessionId).toBe(s.id);
  });

  it('asks before an unallowed tool runs, even though the user default is to bypass permissions, and honours allow and deny', async () => {
    const ask = (file: string) => sessions.create(project, 'claude', `Use the Write tool to create ${file} containing the word ok. Do not use any other tool. If the write is refused, do not retry; end your turn.`, 'default');
    const allowed = ask('src/app/allowed.txt');
    const pending = await until(allowed.id, (r) => of(r, 'approval').some((a) => a.state === 'pending'), 120_000);
    expect(of(pending, 'init')[0].permissionMode).toBe('default');
    const request = of(pending, 'approval').find((a) => a.state === 'pending')!;
    expect(request.tool).toBe('Write');
    sessions.decide(allowed.id, request.approvalId, 'allow');
    await until(allowed.id, finished);
    expect(fs.existsSync(path.join(root, 'src/app/allowed.txt'))).toBe(true);

    const denied = ask('src/app/denied.txt');
    const waiting = await until(denied.id, (r) => of(r, 'approval').some((a) => a.state === 'pending'), 120_000);
    sessions.decide(denied.id, of(waiting, 'approval').find((a) => a.state === 'pending')!.approvalId, 'deny');
    await until(denied.id, finished);
    expect(fs.existsSync(path.join(root, 'src/app/denied.txt'))).toBe(false);
  });

  it('continues a finished session with its own context', async () => {
    const first = sessions.create(project, 'claude', 'Remember the code word PELICAN-7. Reply with just "noted".', 'plan');
    const r1 = await finishRefusing(first.id);
    expect(r1.status).toBe('completed');
    sessions.continue(first.id, 'What was the code word? Reply with just the code word.');
    const r2 = await finishRefusing(first.id, (r) => r.turn === 2 && finished(r));
    expect(r2.status).toBe('completed');
    expect(of(r2, 'text').filter((t) => t.turn === 2).map((t) => t.text).join(' ')).toContain('PELICAN-7');
    expect(new Set(of(r2, 'init').map((i) => i.providerSessionId)).size).toBe(1);
  });

  it('cancels a running session promptly', async () => {
    const s = sessions.create(project, 'claude', 'Write a 3000-word essay about the history of version control, in full, in your reply.', 'plan');
    await until(s.id, (r) => r.status === 'running', 60_000);
    const asked = Date.now();
    expect(sessions.cancel(s.id)).toBe(true);
    const r = await until(s.id, finished, 30_000);
    expect(r.status).toBe('cancelled');
    expect(Date.now() - asked).toBeLessThan(30_000);
  });
});

describe('Codex through the Codex SDK', () => {
  it('starts in the repository root, reads AGENTS.md, streams items, and resumes the thread', async () => {
    const s = sessions.create(project, 'codex', 'Without changing any file, reply with the repository sentinel stated in AGENTS.md and nothing else.', 'read-only');
    const r = await until(s.id, finished);
    expect(r.status).toBe('completed');
    expect(of(r, 'text').map((t) => t.text).join(' ')).toContain('KIWI-42');
    const thread = r.providerSessionId;
    expect(thread).toBeTruthy();
    sessions.continue(s.id, 'Reply with the same sentinel again, nothing else.');
    const r2 = await until(s.id, (x) => x.turn === 2 && finished(x));
    expect(r2.status).toBe('completed');
    expect(r2.providerSessionId).toBe(thread);
  });

  it('cancels a running turn', async () => {
    const s = sessions.create(project, 'codex', 'Without changing files, list every file in this repository and explain each one in detail.', 'read-only');
    await until(s.id, (r) => r.status === 'running', 120_000);
    expect(sessions.cancel(s.id)).toBe(true);
    const r = await until(s.id, finished, 30_000);
    expect(r.status).toBe('cancelled');
  });
});
