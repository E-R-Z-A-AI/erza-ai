import fs from 'node:fs';
import path from 'node:path';
import type { KitChangesResponse, KitCommit, KitPlanResponse, KitProject } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { COMMITS_FILE, INSTALLER, isBundled, kitSource } from './kit.ts';
import { wiringUpToDate } from './kit-wiring.ts';
import { detectHarness } from './workflow.ts';

const CHANGELOGS = ['CHANGELOG.md', 'RELEASES.md'];
const FIELD = '\x1f';

async function git(config: Config, args: string[]): Promise<string | null> {
  const r = await runProcess(config.git, ['-C', config.kitDir, ...args], { cwd: config.kitDir, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars });
  return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout : null;
}

const commitsOf = (text: string, field: string): KitCommit[] => text.split(/\r?\n/).filter(Boolean).map((line) => {
  const [hash, date, ...subject] = line.split(field);
  return { hash, date: date ?? '', subject: subject.join(field) };
});

async function log(config: Config, range: string[]): Promise<KitCommit[]> {
  return commitsOf(await git(config, ['log', `-n${config.kitLogCommits}`, `--format=%h${FIELD}%ad${FIELD}%s`, '--date=short', ...range]) ?? '', FIELD);
}

interface KitHistory { recent: () => Promise<KitCommit[]>; after: (commitOrRelease: string) => Promise<{ behind: number | null; since: KitCommit[] }> }

const RELEASE = /^v\d+\.\d+\.\d+$/;
const isRelease = (c: KitCommit) => RELEASE.test(c.hash);

// A bundled copy has no git history: its COMMITS file (the kit's log, newest first, with a "vX.Y.Z" row opening each
// release, written by scripts/kit-release.ts) stands in, and without one nothing is listed and how far behind a project
// is stays unknown. A release row is where a stamp "vX.Y.Z" sits; it is not a change and is not counted.
function history(config: Config): KitHistory {
  if (isBundled(config.kitDir)) {
    const file = path.join(config.kitDir, COMMITS_FILE);
    const all = fs.existsSync(file) ? commitsOf(fs.readFileSync(file, 'utf8'), '\t') : [];
    return {
      recent: async () => all.filter((c) => !isRelease(c)).slice(0, config.kitLogCommits),
      after: async (key) => {
        const at = all.findIndex((c) => (isRelease(c) ? c.hash === key : c.hash.startsWith(key) || key.startsWith(c.hash)));
        const above = all.slice(0, Math.max(at, 0)).filter((c) => !isRelease(c));
        return at < 0 ? { behind: null, since: [] } : { behind: above.length, since: above.slice(0, config.kitLogCommits) };
      },
    };
  }
  return {
    recent: () => log(config, []),
    after: async (commit) => {
      const count = await git(config, ['rev-list', '--count', `${commit}..HEAD`]);
      const behind = count === null ? null : Number(count.trim());
      return { behind, since: behind ? await log(config, [`${commit}..HEAD`]) : [] };
    },
  };
}

// A stamp is "<version> <date> profile=<p>". Earlier kits wrote a git describe ("45d1184", "v1-3-g45d1184"), whose commit is the hex part.
export function stampCommit(stamp: string | null): string | null {
  return /(?:^|-g)([0-9a-f]{7,40})(?:-dirty)?$/.exec(stamp?.split(/\s+/)[0] ?? '')?.[1] ?? null;
}

async function projectState(kit: KitHistory, p: { id: string; name: string; path: string }): Promise<KitProject> {
  const stamp = detectHarness(p.path).version;
  const first = stamp?.split(/\s+/)[0] ?? '';
  const key = RELEASE.test(first) ? first : stampCommit(stamp);
  const { behind, since } = key ? await kit.after(key) : { behind: null, since: [] };
  return { id: p.id, name: p.name, stamp: stamp?.split(/\s+/)[0] ?? null, installedOn: stamp?.split(/\s+/)[1] ?? null, behind, since };
}

export async function kitChanges(config: Config, projects: { id: string; name: string; path: string }[]): Promise<KitChangesResponse> {
  const kit = await kitSource(config);
  if (!kit.available) return { kit, commits: [], changelog: null, projects: [] };
  const name = CHANGELOGS.find((f) => fs.existsSync(path.join(config.kitDir, f)));
  const changelog = name ? { path: name, text: redactSecrets(fs.readFileSync(path.join(config.kitDir, name), 'utf8').slice(0, config.fileLimitChars)).text } : null;
  const installed = projects.filter((p) => fs.existsSync(p.path) && detectHarness(p.path).layout !== 'none');
  const past = history(config);
  return { kit, commits: await past.recent(), changelog, projects: await Promise.all(installed.map((p) => projectState(past, p))) };
}

// Kit projects and how many kit commits each is behind; empty when the kit itself is not found.
export async function kitUpdates(config: Config, projects: { id: string; name: string; path: string }[]): Promise<KitProject[]> {
  if (!(await kitSource(config)).available) return [];
  const past = history(config);
  return Promise.all(projects.filter((p) => fs.existsSync(p.path) && detectHarness(p.path).layout !== 'none').map((p) => projectState(past, p)));
}

function kitFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isSymbolicLink()) return [];
    const full = path.join(dir, e.name);
    return e.isDirectory() ? kitFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

const sameBytes = (a: string, b: string) => fs.readFileSync(a).equals(fs.readFileSync(b));

// What install.ps1 -Update would do, decided by the installer's own $engine pattern and $wiring list, read from
// its text; when that text changes shape the plan says it is unknown instead of guessing.
export function updatePlan(config: Config, root: string): KitPlanResponse {
  const layout = detectHarness(root).layout;
  const unknown = (reason: string): KitPlanResponse => ({ known: false, reason, layout, files: [] });
  const installer = path.join(config.kitDir, INSTALLER);
  const source = path.join(config.kitDir, 'kit');
  if (!fs.existsSync(installer) || !fs.existsSync(source)) return unknown(`No kit installer at ${installer}.`);
  const text = fs.readFileSync(installer, 'utf8');
  const engine = /^\$engine\s*=\s*'([^']+)'/m.exec(text)?.[1];
  const wiring = /^\$wiring\s*=\s*@\(([^)]*)\)/m.exec(text)?.[1];
  if (!engine || wiring === undefined) return unknown(`${INSTALLER} no longer states $engine and $wiring in the form this app reads, so what an update replaces is unknown.`);
  let pattern: RegExp;
  // PowerShell's -match ignores case.
  try { pattern = new RegExp(engine, 'i'); } catch { return unknown(`${INSTALLER}'s $engine pattern is not one this app can evaluate.`); }
  const merged = new Set([...wiring.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  // A core install skips the full-only skeletons, and so does -Update: the plan lists what the stamp's profile installs.
  const fullOnly = /^\$fullOnly\s*=\s*'([^']+)'/m.exec(text)?.[1];
  const full = /profile=full/.test(detectHarness(root).version ?? '');
  const retired = [...(/^\$retiredHooks\s*=\s*@\(([^)]*)\)/m.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const hooksDir = path.join(source, '.claude/hooks');
  const hookNames = [...(fs.existsSync(hooksDir) ? kitFiles(hooksDir) : []).filter((f) => f.endsWith('.ps1')).map((f) => path.basename(f, '.ps1')), ...retired];
  const files = kitFiles(source).sort().filter((rel) => full || !fullOnly || !new RegExp(fullOnly, 'i').test(rel)).map((rel) => {
    const target = path.join(root, rel);
    const action = merged.has(rel) ? (fs.existsSync(target) && wiringUpToDate(path.join(source, rel), target, hookNames) ? 'same' as const : 'merge' as const)
      : !fs.existsSync(target) ? 'add' as const
        : !pattern.test(rel) ? 'keep' as const
          : sameBytes(path.join(source, rel), target) ? 'same' as const : 'replace' as const;
    return { path: rel, action };
  });
  return { known: true, reason: null, layout, files };
}
