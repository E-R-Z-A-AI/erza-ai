import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BUNDLED_KIT_DIR } from '../server/src/shared/config.ts';

const VERSION = 'VERSION';
const COMMITS = 'COMMITS';
const RELEASED_AT = 'RELEASED_AT';
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)/;

export interface Release { version: string; since: string | null; commits: string[]; head: string }

const git = (root: string, args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

export function nextVersion(current: string, bump: string): string {
  const explicit = /^v?(\d+\.\d+\.\d+)$/.exec(bump);
  if (explicit) return `v${explicit[1]}`;
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`VERSION "${current}" holds no x.y.z to bump; pass the version itself, e.g. 2.1.0.`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bump === 'major') return `v${major + 1}.0.0`;
  if (bump === 'minor') return `v${major}.${minor + 1}.0`;
  if (bump === 'patch') return `v${major}.${minor}.${patch + 1}`;
  throw new Error('bump must be major, minor, patch or a version like 2.1.0.');
}

// Bumps VERSION and prepends what changed under the kit folder since RELEASED_AT to COMMITS; the release row
// ("vX.Y.Z", date, subject) opens its group so a project stamped with that version can be placed in the log.
export function releaseKit(kit: string, bump: string, options: { dryRun?: boolean; today?: string } = {}): Release {
  const root = git(kit, ['rev-parse', '--show-toplevel']).trim();
  const rel = path.relative(root, kit).split(path.sep).join('/');
  const own = [VERSION, COMMITS, RELEASED_AT].map((f) => `:(exclude)${rel}/${f}`);
  const dirty = git(root, ['status', '--porcelain', '--', rel, ...own]).trim();
  if (dirty) throw new Error(`The kit has uncommitted changes; commit them first so the release names them:\n${dirty}`);
  const releasedFile = path.join(kit, RELEASED_AT);
  const since = fs.existsSync(releasedFile) ? fs.readFileSync(releasedFile, 'utf8').trim() : null;
  if (!since) throw new Error(`${RELEASED_AT} is missing: it holds the repository commit of the last release.`);
  const commits = git(root, ['log', '--format=%h%x09%ad%x09%s', '--date=short', `${since}..HEAD`, '--', rel, ...own]).split('\n').filter(Boolean);
  if (!commits.length) throw new Error(`Nothing to release: no commit under ${rel} since ${since.slice(0, 8)}.`);
  const current = fs.readFileSync(path.join(kit, VERSION), 'utf8').split(/\r?\n/)[0].trim();
  const version = nextVersion(current, bump);
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const log = fs.readFileSync(path.join(kit, COMMITS), 'utf8');
  if (!options.dryRun) {
    fs.writeFileSync(path.join(kit, VERSION), `${version}\n`);
    fs.writeFileSync(path.join(kit, COMMITS), `${[`${version}\t${today}\tRelease ${version}`, ...commits].join('\n')}\n${log}`);
    fs.writeFileSync(releasedFile, `${head}\n`);
  }
  return { version, since, commits, head };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const bump = args.find((a) => !a.startsWith('--'));
  if (!bump) { console.error('usage: node scripts/kit-release.ts <major|minor|patch|x.y.z> [--dry-run]'); process.exit(2); }
  try {
    const r = releaseKit(BUNDLED_KIT_DIR, bump, { dryRun: args.includes('--dry-run') });
    console.log(`${args.includes('--dry-run') ? 'Would release' : 'Released'} kit ${r.version}: ${r.commits.length} change${r.commits.length === 1 ? '' : 's'} since ${r.since?.slice(0, 8)}`);
    for (const c of r.commits) console.log(`  ${c.replaceAll('\t', '  ')}`);
    if (!args.includes('--dry-run')) console.log('Commit vendor/agent-harness-kit (VERSION, COMMITS, RELEASED_AT) to finish.');
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
