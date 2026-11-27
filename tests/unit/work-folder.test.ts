import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ProjectRecord } from '../../server/src/features/projects/index.ts';
import { createProviders, SessionManager } from '../../server/src/features/sessions/index.ts';
import { explainHookTimeout } from '../../server/src/features/sessions/providers/claude.ts';
import type { ProviderAdapter } from '../../server/src/features/sessions/providers/types.ts';
import { workFolderProblem } from '../../server/src/features/sessions/work-folder.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const scratch = tempDir('work-folder');
afterAll(() => removeTree(scratch));

const copy = (name: string, gitfile?: string) => {
  const dir = path.join(scratch, name);
  fs.mkdirSync(dir, { recursive: true });
  if (gitfile !== undefined) fs.writeFileSync(path.join(dir, '.git'), gitfile);
  return dir;
};

describe('the check on a session working folder', () => {
  it('passes a plain folder and a copy whose git directory exists', () => {
    const real = path.join(scratch, 'main', '.git', 'worktrees', 'a');
    fs.mkdirSync(real, { recursive: true });
    fs.writeFileSync(path.join(real, 'HEAD'), 'ref: refs/heads/x\n');
    expect(workFolderProblem(copy('plain'))).toBeNull();
    expect(workFolderProblem(copy('good', `gitdir: ${real}\n`))).toBeNull();
  });

  it('names a missing folder, a copy pointing at a missing git directory, and a malformed pointer', () => {
    expect(workFolderProblem(path.join(scratch, 'gone'))).toMatch(/does not exist/);
    expect(workFolderProblem(copy('dangling', `gitdir: ${path.join(scratch, 'nowhere')}\n`))).toMatch(/missing or is not a repository/);
    expect(workFolderProblem(copy('junk', 'hello'))).toMatch(/does not point to a repository/);
  });
});

describe('a turn in a broken working folder', () => {
  const config = loadConfig({ ...process.env, ACC_DATA_DIR: tempDir('work-folder-data'), ACC_TURN_START_TIMEOUT_MS: '200' });
  const base = createProviders(config).find((p) => p.descriptor.id === 'claude')!;
  let ran = 0;
  let silent = false;
  const adapter: ProviderAdapter = { ...base, executable: () => null, runTurn: (ctx) => { ran++; return silent ? new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('stopped')))) : Promise.resolve(); } };
  const sessions = new SessionManager(config, new Store(config.dataDir), [adapter]);
  afterAll(() => sessions.shutdown());
  const project = (root: string) => ({ id: 'p', path: root, name: 'p', addedAt: new Date().toISOString(), workspaceId: 'w', kind: 'software', description: '', goals: '', items: [], enabledSkills: [], enabledMcp: [], aliases: [] }) as unknown as ProjectRecord;
  const settled = async (id: string) => { for (let i = 0; i < 100 && sessions.isActive(id); i++) await new Promise((r) => setTimeout(r, 50)); return sessions.get(id)!; };

  it('fails at once with the copy and the cure, and never starts the runtime', async () => {
    const root = copy('broken', `gitdir: ${path.join(scratch, 'nowhere')}\n`);
    const r = await settled(sessions.create(project(root), 'claude', 'hello').id);
    expect(r.status).toBe('failed');
    expect(JSON.stringify(r.events)).toMatch(/working folder .*broken.* is unusable.*start the work again/s);
    expect(ran).toBe(0);
  });

  it('cancels a turn that gives no sign of life, saying so', async () => {
    silent = true;
    const r = await settled(sessions.create(project(copy('quiet')), 'claude', 'hello').id);
    expect(ran).toBe(1);
    expect(r.status).toBe('cancelled');
    expect(JSON.stringify(r.events)).toMatch(/no sign of life/);
  });
});

describe('the refusal Claude Code gives when ERZA\'s check times out', () => {
  it('says whose check it was and what to do, and leaves other text alone', () => {
    expect(explainHookTimeout('PreToolUse hook did not respond before its timeout (host client may be unreachable).')).toMatch(/ERZA's own tool-call check.*ACC_CLAUDE_HOOK_TIMEOUT_SEC/);
    expect(explainHookTimeout('file not found')).toBe('file not found');
  });
});
