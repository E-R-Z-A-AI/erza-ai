import fs from 'node:fs';
import path from 'node:path';
import type { PackManifest, PackSource } from '../../../../contracts/api.ts';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const REPO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const TREE = /^[0-9a-f]{40,64}$/;
const SUBPATH = /^[\w.-]+(?:\/[\w.-]+)*$/;
const REF = /^(?!-)(?!.*\.\.)[\w./-]{1,200}$/;
const PATH_PART = /^[\w.-]+$/;

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
export const subpath = (p: unknown): p is string => typeof p === 'string' && SUBPATH.test(p) && !p.split('/').includes('..');

export const isRef = (ref: unknown): ref is string => typeof ref === 'string' && (ref === '' || REF.test(ref));
export const isCommit = (c: string): boolean => COMMIT.test(c);

const repoPath = (u: URL) => u.pathname.replace(/\/+$/, '').replace(/\.git$/, '');

// Why a pasted link cannot be a pack source, or null when it can: any https host, never a login inside the link.
export function repoProblem(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return 'That is not a web address.'; }
  if (u.protocol !== 'https:') return 'Only https links are accepted.';
  if (u.username || u.password) return 'The link holds a user name or token. ERZA does not handle credentials: paste the plain https link of a public repository.';
  if (u.search || u.hash) return 'Paste the repository link without ? or # parts.';
  const parts = repoPath(u).split('/').filter(Boolean);
  if (!parts.length || !parts.every((p) => PATH_PART.test(p) && p !== '..' && p !== '.')) return 'That link does not name a repository.';
  return null;
}

export const plainRepo = (url: string): string => { const u = new URL(url); return `https://${u.host}${repoPath(u)}`; };

export const pinned = (pack: PackManifest): boolean => pack.sources.every((s) => COMMIT.test(s.commit));

export const sourceFolder = (source: PackSource): string => source.repo.split('/').slice(-2).join('-');

// A manifest goes straight into git arguments and folder names, so every field that does is checked here.
export function checkManifest(raw: unknown, file: string, yours = false): PackManifest {
  const m = raw as PackManifest;
  const fail = (why: string) => { throw new Error(`Pack manifest ${file}: ${why}`); };
  if (!m || typeof m !== 'object') fail('not an object');
  if (typeof m.id !== 'string' || !ID.test(m.id)) fail('id must be lowercase letters, digits and dashes');
  for (const key of ['name', 'purpose', 'license', 'attribution'] as const) if (typeof m[key] !== 'string' || !m[key]) fail(`${key} is required`);
  if (!strings(m.requirements) || !strings(m.acceptance)) fail('requirements and acceptance must be lists of text');
  if (m.review?.status !== 'unreviewed' && !(m.review?.status === 'reviewed' && typeof m.review.date === 'string')) fail('review must be unreviewed, or reviewed with a date');
  if (!Array.isArray(m.sources) || m.sources.length === 0) fail('at least one source is required');
  for (const s of m.sources) {
    if (yours ? repoProblem(s.repo) !== null || plainRepo(s.repo) !== s.repo : !REPO.test(s.repo)) fail(`${s.repo} is not an https ${yours ? '' : 'GitHub '}repository URL`);
    if (s.ref !== undefined && !isRef(s.ref)) fail(`${s.repo}: ref is not a branch or tag name`);
    if (s.commit !== '' && !COMMIT.test(s.commit)) fail(`${s.repo}: commit must be a full 40-character SHA, or empty until pinned`);
    if (s.licenseFile !== null && !subpath(s.licenseFile)) fail(`${s.repo}: licenseFile must be a path inside the repository`);
    if (!Array.isArray(s.skills) || s.skills.length === 0 || !s.skills.every((k) => subpath(k.path) && typeof k.license === 'string')) fail(`${s.repo}: every skill needs a path inside the repository and a license`);
    if (!s.skills.every((k) => (k.tree === undefined || TREE.test(k.tree)) && (k.scripts === undefined || typeof k.scripts === 'boolean'))) fail(`${s.repo}: a skill's tree must be a git hash and scripts true or false`);
  }
  if (new Set(m.sources.map(sourceFolder)).size !== m.sources.length) fail('each repository may appear once');
  if ((m.origin === 'yours') !== yours) fail(yours ? 'origin must be yours' : 'a shipped manifest has no origin');
  return m;
}

export function loadManifests(dir: string): PackManifest[] {
  const packs = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => checkManifest(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f));
  if (new Set(packs.map((p) => p.id)).size !== packs.length) throw new Error('Two pack manifests share an id.');
  return packs;
}
