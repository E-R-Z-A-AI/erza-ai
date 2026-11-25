import type { HarnessSpec, TaskDetail } from '../../../../contracts/api.ts';
import { runProcess } from '../../shared/process.ts';

export interface DriftGit { git: string; timeoutMs: number }

// The time of the last commit that changed a file, or null outside git or before its first commit.
async function lastCommit(root: string, file: string, g: DriftGit): Promise<string | null> {
  const r = await runProcess(g.git, ['-C', root, '-c', 'core.fsmonitor=false', 'log', '-1', '--format=%cI', '--', file], { cwd: root, timeoutMs: g.timeoutMs, outputLimitChars: 200 });
  const at = r.outcome === 'exited' && r.exitCode === 0 ? r.stdout.trim() : '';
  return at || null;
}

// A spec committed after a task that read it reached done; the task's done time is its contract's last commit while done.
export async function withDrift(root: string, specs: HarnessSpec[], tasks: TaskDetail[], g: DriftGit): Promise<HarnessSpec[]> {
  const done = new Map(tasks.filter((t) => (t.fields.state ?? '').toLowerCase() === 'done').map((t) => [t.key, t]));
  const times = new Map<string, Promise<string | null>>();
  const when = (file: string) => { let held = times.get(file); if (!held) { held = lastCommit(root, file, g); times.set(file, held); } return held; };
  return Promise.all(specs.map(async (s) => {
    const readers = s.tasks.filter((k) => done.has(k));
    if (!readers.length) return s;
    const specModified = await when(s.path);
    if (!specModified) return s;
    const drift: HarnessSpec['drift'] = [];
    for (const key of readers) {
      const doneAt = await when(`${done.get(key)!.folder}/CONTRACT.md`);
      if (doneAt && Date.parse(specModified) > Date.parse(doneAt)) drift.push({ task: key, doneAt, specModified });
    }
    return drift.length ? { ...s, drift } : s;
  }));
}
