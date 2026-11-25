import fs from 'node:fs';
import path from 'node:path';
import { clip } from '../../../shared/text.ts';

export function readCapped(file: string, bytes: number): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(bytes);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, bytes, 0)).toString('utf8');
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

const body = (markdown: string) => markdown.replace(/^﻿/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/<!--[\s\S]*?-->/g, '');

export function titleOf(markdown: string): string | null {
  return /^#\s+(.+?)\s*#*\s*$/m.exec(body(markdown))?.[1]?.replace(/[`*_[\]]/g, '').trim() || null;
}

// A template's unfilled "{...}" stands where prose will go, so it is passed over like a heading.
const PLACEHOLDER = /^\{[\s\S]*\}$/;

// The first paragraph of prose: headings, badges, images, tables, rules, code fences and placeholders are passed over.
export function firstParagraph(markdown: string, max: number): string {
  const lines = body(markdown).split(/\r?\n/);
  let out: string[] = [];
  let fenced = false;
  let listed = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('```') || line.startsWith('~~~')) { fenced = !fenced; if (out.length) break; continue; }
    // A list item's wrapped lines belong to the list until a blank line ends it.
    listed = !!line && (listed || /^([-*+]\s|\d+[.)]\s)/.test(line));
    const skip = fenced || !line || listed || /^(#|\||!\[|\[!\[|<|-{3,}|={3,}|>)/.test(line);
    if (skip) {
      if (out.length && !PLACEHOLDER.test(out.join(' '))) break;
      out = [];
      continue;
    }
    out.push(line);
  }
  if (PLACEHOLDER.test(out.join(' '))) return '';
  return clip(oneLine(out.join(' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '')), max);
}

export interface Manifest { technologies: string[]; names: string[] }

const keysOf = (block: string | undefined) => [...(block ?? '').matchAll(/^\s*"?([\w@./-]+)"?\s*[=:]/gm)].map((m) => m[1]);

function packageJson(text: string): Manifest {
  try {
    const json = JSON.parse(text) as { name?: string; dependencies?: object; devDependencies?: object };
    return { technologies: ['Node.js', ...Object.keys(json.dependencies ?? {}), ...Object.keys(json.devDependencies ?? {})], names: json.name ? [json.name.replace(/^@[^/]+\//, '')] : [] };
  } catch { return { technologies: ['Node.js'], names: [] }; }
}

// A web SDK or any Microsoft.AspNetCore package means ASP.NET Core, which no package is named exactly.
const dotnet = (text: string, tag: string): Manifest => {
  const packages = [...text.matchAll(new RegExp(`<${tag}\\s+Include="([^"]+)"`, 'g'))].map((m) => m[1]);
  const web = /Sdk="Microsoft\.NET\.Sdk\.Web"/.test(text) || packages.some((p) => p.startsWith('Microsoft.AspNetCore'));
  return { technologies: ['.NET', ...(web ? ['ASP.NET Core'] : []), ...packages], names: [] };
};
const csproj = (text: string): Manifest => dotnet(text, 'PackageReference');
const centralPackages = (text: string): Manifest => dotnet(text, 'PackageVersion');
const solution = (): Manifest => ({ technologies: ['.NET'], names: [] });

function pyproject(text: string): Manifest {
  const deps = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(text)?.[1] ?? '';
  return { technologies: ['Python', ...[...deps.matchAll(/"([A-Za-z0-9_.-]+)/g)].map((m) => m[1])], names: [/^name\s*=\s*"([^"]+)"/m.exec(text)?.[1]].filter((n): n is string => !!n) };
}

function cargo(text: string): Manifest {
  return { technologies: ['Rust', ...keysOf(/^\[dependencies\]\s*\n([\s\S]*?)(?=^\[|$(?![\r\n]))/m.exec(text)?.[1])], names: [/^name\s*=\s*"([^"]+)"/m.exec(text)?.[1]].filter((n): n is string => !!n) };
}

function goMod(text: string): Manifest {
  const required = [...text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+v/gm)].map((m) => m[1].split('/').slice(-1)[0]);
  return { technologies: ['Go', ...required], names: [/^module\s+(\S+)/m.exec(text)?.[1]?.split('/').pop()].filter((n): n is string => !!n) };
}

function pubspec(text: string): Manifest {
  return { technologies: [/^\s+flutter:/m.test(text) ? 'Flutter' : 'Dart', ...keysOf(/^dependencies:\s*\n((?:[ \t]+.*\n?)*)/m.exec(text)?.[1]).filter((k) => k !== 'flutter' && k !== 'sdk')], names: [/^name:\s*(\S+)/m.exec(text)?.[1]].filter((n): n is string => !!n) };
}

const MANIFESTS: [RegExp, (text: string) => Manifest][] = [
  [/^package\.json$/, packageJson], [/\.csproj$/, csproj], [/^Directory\.Packages\.props$/, centralPackages], [/\.slnx?$/, solution], [/^pyproject\.toml$/, pyproject], [/^Cargo\.toml$/, cargo], [/^go\.mod$/, goMod], [/^pubspec\.yaml$/, pubspec],
];

export function readManifests(root: string, bytes: number, subfolders: number): Manifest {
  const found: Manifest[] = [];
  const scan = (dir: string, entries: fs.Dirent[]) => {
    for (const e of entries) {
      const read = e.isFile() ? MANIFESTS.find(([pattern]) => pattern.test(e.name)) : undefined;
      const text = read ? readCapped(path.join(dir, e.name), bytes) : null;
      if (read && text !== null) found.push(read[1](text));
    }
  };
  let top: fs.Dirent[] = [];
  try { top = fs.readdirSync(root, { withFileTypes: true }); } catch { return { technologies: [], names: [] }; }
  scan(root, top);
  // shortcut: manifests one level down (src/App/App.csproj) are read for the first few folders only.
  for (const d of top.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').slice(0, subfolders)) {
    const dir = path.join(root, d.name);
    try { scan(dir, fs.readdirSync(dir, { withFileTypes: true })); } catch { /* unreadable folder */ }
  }
  const seen = new Set<string>();
  const technologies = found.flatMap((m) => m.technologies).filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
  return { technologies, names: found.flatMap((m) => m.names) };
}

const ENTRY_CANDIDATES = [
  'AGENTS.md', 'README.md', 'src/main.ts', 'src/index.ts', 'src/main.tsx', 'src/App.tsx', 'server/src/main.ts', 'index.ts', 'index.js', 'main.py', 'app.py', 'manage.py',
  'src/main.rs', 'main.go', 'cmd/main.go', 'Program.cs', 'lib/main.dart', 'src/Program.cs',
];

export function entryFiles(root: string, indexed: string[] | null, max: number): string[] {
  const has = indexed ? new Set(indexed) : null;
  const exists = (rel: string) => (has ? has.has(rel) : fs.existsSync(path.join(root, rel)));
  return ENTRY_CANDIDATES.filter(exists).slice(0, max);
}

// Words of the file and folder names, the ones that mark one project out: common in some files, not in all.
export function distinctiveTerms(paths: string[], o: { max: number; minLength: number; commonShare: number; minCount: number }): string[] {
  if (!paths.length) return [];
  const counts = new Map<string, number>();
  for (const p of paths) {
    const words = new Set(p.replace(/\.[^./\\]+$/, '').split(/[^\p{L}\p{N}]+/u).flatMap((w) => w.split(/(?<=[a-z])(?=[A-Z])/)).map((w) => w.toLowerCase()).filter((w) => w.length >= o.minLength && !/^\d+$/.test(w)));
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const ceiling = Math.max(o.minCount, paths.length * o.commonShare);
  return [...counts].filter(([, n]) => n >= o.minCount && n <= ceiling).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, o.max).map(([w]) => w);
}
