import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillDisclosure } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { scanText } from '../../shared/scan.ts';

const INTERPRETERS: Record<string, string> = {
  '.ps1': 'PowerShell', '.sh': 'shell', '.bash': 'shell', '.py': 'Python', '.js': 'Node.js', '.mjs': 'Node.js', '.cjs': 'Node.js',
  '.ts': 'TypeScript', '.cmd': 'cmd', '.bat': 'cmd', '.exe': 'native executable', '.rb': 'Ruby', '.pl': 'Perl',
};
const TEXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.toml', '.html', '.css', '.csv', '.xml', '.env', '.ini', '.cfg', ...Object.keys(INTERPRETERS)]);
export const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
const SECRET_PATTERNS = [
  /(?:~|\$HOME|%USERPROFILE%)?[\\/]?\.(?:ssh|aws|gnupg|kube|docker)[\\/][\w./\\-]*/gi,
  /(?:^|[\s"'`(/\\])\.env(?:\.[\w-]+)?\b/gim,
  /\b(?:credentials?|\.npmrc|\.netrc|id_rsa|id_ed25519)\b(?:\.json)?/gi,
  /\b[A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD)\b/g,
];
export const SCRIPT_EXTENSIONS = Object.keys(INTERPRETERS);
export interface DisclosureLimits { files: number; bytesPerFile: number; reported: number; depth: number; scan: Pick<Config, 'scanMaxChars' | 'scanPhrases'> }

function walk(dir: string, prefix: string, into: string[], limit: number, depth: number): void {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (into.length >= limit) return;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) { if (depth > 0 && e.name !== 'node_modules' && e.name !== '.git') walk(path.join(dir, e.name), rel, into, limit, depth - 1); }
    else if (e.isFile()) into.push(rel);
  }
}

function head(file: string, size: number, max: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(size, max));
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0));
  } finally { fs.closeSync(fd); }
}

function interpreterOf(rel: string, bytes: Buffer): string | null {
  const byExt = INTERPRETERS[path.extname(rel).toLowerCase()];
  if (byExt) return byExt;
  const shebang = /^#!\s*(?:\/usr\/bin\/env\s+)?(\S+)/.exec(bytes.toString('latin1', 0, 120));
  return shebang ? path.basename(shebang[1]) : null;
}

// Only reads files; nothing in the folder is executed or imported.
export function disclose(dir: string, limits: DisclosureLimits): SkillDisclosure {
  const rels: string[] = [];
  walk(dir, '', rels, limits.files, limits.depth);
  const hash = createHash('sha256');
  const scripts: SkillDisclosure['scripts'] = [];
  const urls = new Set<string>();
  const secrets = new Set<string>();
  const checks: SkillDisclosure['checks'] = [];
  let total = 0;
  for (const rel of rels) {
    const full = path.join(dir, rel);
    let size: number;
    let bytes: Buffer;
    try { size = fs.statSync(full).size; bytes = head(full, size, limits.bytesPerFile); } catch { continue; }
    total += size;
    hash.update(`${rel}\0${size}\0`).update(bytes);
    const interpreter = interpreterOf(rel, bytes);
    if (interpreter) scripts.push({ path: rel, interpreter });
    if (!TEXT.has(path.extname(rel).toLowerCase()) && !interpreter && path.extname(rel) !== '') continue;
    const text = bytes.toString('utf8');
    for (const m of text.matchAll(URL_PATTERN)) urls.add(m[0].replace(/[.,;:]+$/, ''));
    for (const pattern of SECRET_PATTERNS) for (const m of text.matchAll(pattern)) secrets.add(`${rel}: ${m[0].trim()}`);
    for (const f of scanText(text, limits.scan)) checks.push({ path: rel, ...f });
  }
  return { scripts, urls: [...urls].sort().slice(0, limits.reported), secretPaths: [...secrets].sort().slice(0, limits.reported), checks: checks.slice(0, limits.reported), bytes: total, fingerprint: hash.digest('hex') };
}
