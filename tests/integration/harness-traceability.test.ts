import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TaskDetail } from '../../contracts/api.ts';
import { withDrift } from '../../server/src/features/knowledge/drift.ts';
import { readWorkspace } from '../../server/src/features/knowledge/records.ts';
import { tempDir } from '../support/fixture.ts';

const write = (root: string, files: Record<string, string>) => { for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); } };
const spec = (title: string, depends: string, criteria: string[]) => `# ${title}\n\n**Depends on:** ${depends} · **Plan:** none · **Decisions:** none\n\nBody that links [02](02-b.md) without depending on it.\n\n## 6. Acceptance criteria\n\n${criteria.map((c) => `- **${c}** something holds.`).join('\n')}\n\n## 7. Deferred decisions\n\n- none\n`;
const task = (key: string, state: string, text: string): TaskDetail => ({ key, folder: `.agents/tasks/${key.split('/')[1]}`, fields: { state }, writes: [], needs: [], provides: [], readsFirst: [text], sections: [], accept: [], reportSections: [], reason: null, instructions: '' });

function workspaceRoot() {
  const root = tempDir('trace');
  write(root, {
    '.agents/specs/01-a.md': spec('01 — A', 'none', ['AC-1', 'AC-2']),
    '.agents/specs/02-b.md': spec('02 — B', '[01](01-a.md)', ['AC-1']),
    '.agents/specs/03-c.md': spec('03 — C', '[04](04-d.md)', []),
    '.agents/specs/04-d.md': spec('04 — D', '[03](03-c.md)', []),
  });
  return root;
}

describe('harness traceability between specs, criteria and tasks', () => {
  it('AC-1: follows the Depends on line only, inverts it, and reports a cycle once without looping', () => {
    const ws = readWorkspace(workspaceRoot(), [], new Map(), 100_000, 100);
    const by = (n: string) => ws.specs.find((s) => s.number === n)!;
    expect(by('02').dependsOn).toEqual(['.agents/specs/01-a.md']);
    expect(by('01').dependsOn).toEqual([]);
    expect(by('01').dependedBy).toEqual(['.agents/specs/02-b.md']);
    expect(ws.cycles).toHaveLength(1);
    expect([...ws.cycles[0]].sort()).toEqual(['.agents/specs/03-c.md', '.agents/specs/04-d.md']);
  });

  it('AC-2 and AC-3: a task covers only the criterion it names, an uncovered one shows no task, and built follows the done tasks', () => {
    const root = workspaceRoot();
    const partial = readWorkspace(root, [task('w/t1', 'done', 'see specs/01-a.md#AC-2'), task('w/t2', 'active', 'reads specs/01-a.md#AC-1')], new Map(), 100_000, 100);
    const a = partial.specs.find((s) => s.number === '01')!;
    expect(a.criteria).toEqual([{ id: 'AC-1', text: 'something holds.', tasks: ['w/t2'] }, { id: 'AC-2', text: 'something holds.', tasks: ['w/t1'] }]);
    expect(a.built).toBe('partial');
    expect(partial.specs.find((s) => s.number === '02')!.built).toBeNull();

    const done = readWorkspace(root, [task('w/t1', 'done', 'specs/01-a.md#AC-2'), task('w/t2', 'done', 'specs/01-a.md#AC-1 and specs/01-a.md#AC-12')], new Map(), 100_000, 100);
    expect(done.specs.find((s) => s.number === '01')!.built).toBe('done');
    const none = readWorkspace(root, [task('w/t3', 'active', 'specs/01-a.md')], new Map(), 100_000, 100);
    expect(none.specs.find((s) => s.number === '01')!.built).toBe('none');
  });

  it('AC-4: a spec committed after its reading task was done shows one drift row; one unchanged since shows none', async () => {
    const root = workspaceRoot();
    write(root, { '.agents/tasks/t1/CONTRACT.md': '---\nstate: done\n---\n', '.agents/tasks/t2/CONTRACT.md': '---\nstate: done\n---\n' });
    const git = (args: string[], date: string) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
    git(['init', '-q'], '2026-01-01T00:00:00Z');
    git(['add', '-A'], '2026-01-01T00:00:00Z');
    git(['commit', '-qm', 'all'], '2026-01-01T00:00:00Z');
    fs.appendFileSync(path.join(root, '.agents/tasks/t1/CONTRACT.md'), 'done now\n');
    git(['commit', '-qam', 't1 done'], '2026-02-01T00:00:00Z');
    fs.appendFileSync(path.join(root, '.agents/specs/01-a.md'), '\nChanged after.\n');
    git(['commit', '-qam', 'spec 01 changed'], '2026-03-01T00:00:00Z');
    fs.appendFileSync(path.join(root, '.agents/tasks/t2/CONTRACT.md'), 'done later\n');
    git(['commit', '-qam', 't2 done'], '2026-04-01T00:00:00Z');

    const tasks = [task('w/t1', 'done', 'specs/01-a.md#AC-1'), task('w/t2', 'done', 'specs/01-a.md#AC-2 and specs/02-b.md#AC-1')];
    const ws = readWorkspace(root, tasks, new Map(), 100_000, 100);
    const specs = await withDrift(root, ws.specs, tasks, { git: 'git', timeoutMs: 15_000 });
    const drift = specs.find((s) => s.number === '01')!.drift;
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({ task: 'w/t1' });
    expect(Date.parse(drift[0].specModified)).toBeGreaterThan(Date.parse(drift[0].doneAt));
    expect(specs.find((s) => s.number === '02')!.drift).toEqual([]);
  }, 60_000);
});
