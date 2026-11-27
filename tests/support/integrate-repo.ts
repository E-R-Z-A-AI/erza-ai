import fs from 'node:fs';
import path from 'node:path';
import { integrator } from '../../server/src/features/isolation/index.ts';
import { projectBindings, type ProjectWork } from '../../server/src/features/workflows/engine/project-wiring.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from './app.ts';
import { git, plainRepo, tempDir } from './fixture.ts';

export const RUN = 'abcdef12-run';
export const RUN_BRANCH = 'card/run-abcdef12';

// A branch made from the run's start with one file written, without leaving the checkout on it.
function branch(repo: string, name: string, file: string, text: string): void {
  git(repo, 'checkout', '-q', '-b', name, RUN_BRANCH);
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', `${name} work`);
  git(repo, 'checkout', '-q', '-');
}

// Three item branches of one run: a, and b clashing with a on the same file, and c on its own file.
export function integrateWorld(more: Partial<ProjectWork> = {}) {
  const repo = plainRepo('integrate');
  git(repo, 'branch', RUN_BRANCH);
  for (const [k, file] of [['a', 'src/shared.txt'], ['b', 'src/shared.txt'], ['c', 'docs/c.txt']] as const) branch(repo, `${RUN_BRANCH}-${k}`, file, `${k}\n`);
  const config = loadConfig(isolatedEnv(tempDir('integrate-data')));
  const audit: { action: string; detail: string }[] = [];
  const copies = ['a', 'b', 'c'].map((k) => ({ runId: `item-${k}`, branch: `${RUN_BRANCH}-${k}` }));
  const work = { ready: async () => [], admit: async () => {}, working: async () => {}, ended: async () => true, freeSlots: () => 9, freeCopies: () => 9, dropEmpty: async () => 0, releaseMerged: async () => 0, undeclared: 'alone' as const, copies: (ids: string[]) => copies.filter((c) => ids.includes(c.runId)), integrate: integrator(config), merged: async () => false, lockMs: 5_000, ...more };
  const bindings = projectBindings({
    limits: { filesMax: 10, hashBytes: 10, cardsPerStep: 1, cardsPerRun: 1, commentChars: 100, commentsMax: 100 }, root: () => repo, listFiles: async () => [], kit: {} as never, board: {} as never, label: () => 'X-1',
    work, db: async () => ({}) as never, audit: (r) => { audit.push(r as never); }, children: async (id) => (id === RUN ? copies.map((c) => c.runId) : []), cardOf: async () => null, rootOf: async (id) => id, runBranch: () => RUN_BRANCH,
  });
  const integrate = (branchName: string, mode: 'check' | 'merge' | 'undo') => bindings.integrate!({ runId: RUN, projectId: 'p', branch: branchName, mode });
  const ref = (name: string) => git(repo, 'rev-parse', name).trim();
  return { repo, integrate, ref, audit, work };
}
