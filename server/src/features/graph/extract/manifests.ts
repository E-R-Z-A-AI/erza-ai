import fs from 'node:fs';
import path from 'node:path';

export interface Dependency { ecosystem: string; name: string }
export interface ProjectFile { name: string; rel: string; text: string }

const keysOf = (block: string | undefined) => [...(block ?? '').matchAll(/^\s*"?([\w@./-]+)"?\s*[=:]/gm)].map((m) => m[1]);
const json = (text: string): Record<string, unknown> | null => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; } };
const named = (ecosystem: string, names: string[]): Dependency[] => names.filter(Boolean).map((name) => ({ ecosystem, name }));
const keys = (v: unknown) => Object.keys((v && typeof v === 'object' ? v : {}) as object);

const READERS: [RegExp, (text: string) => Dependency[]][] = [
  [/^package\.json$/, (t) => { const j = json(t); return named('npm', [...keys(j?.dependencies), ...keys(j?.devDependencies)]); }],
  [/\.csproj$/, (t) => named('nuget', [...t.matchAll(/<Project\s+Sdk="([^"]+)"/g), ...t.matchAll(/<PackageReference\s+Include="([^"]+)"/g)].map((m) => m[1]))],
  [/^pyproject\.toml$/, (t) => named('pypi', [...(/dependencies\s*=\s*\[([\s\S]*?)\]/.exec(t)?.[1] ?? '').matchAll(/"([A-Za-z0-9_.-]+)/g)].map((m) => m[1].toLowerCase()))],
  // A line starting with - is an option (-r other.txt, -e .), not a package.
  [/^requirements(-\w+)?\.txt$/, (t) => named('pypi', t.split(/\r?\n/).map((l) => /^\s*([A-Za-z0-9_][A-Za-z0-9_.-]*)/.exec(l.replace(/#.*/, ''))?.[1]?.toLowerCase() ?? ''))],
  [/^Cargo\.toml$/, (t) => named('cargo', keysOf(/^\[dependencies\]\s*\n([\s\S]*?)(?=^\[|$(?![\r\n]))/m.exec(t)?.[1]))],
  [/^go\.mod$/, (t) => named('go', [...t.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+v/gm)].map((m) => m[1]))],
  [/^pubspec\.yaml$/, (t) => named('pub', keysOf(/^dependencies:\s*\n((?:[ \t]+.*\n?)*)/m.exec(t)?.[1]).filter((k) => k !== 'flutter' && k !== 'sdk'))],
  [/^pom\.xml$/, (t) => named('maven', [...t.matchAll(/<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>[\s\S]*?<\/dependency>/g)].map((m) => `${m[1].trim()}:${m[2].trim()}`))],
  [/^Gemfile$/, (t) => named('gem', [...t.matchAll(/^\s*gem\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]))],
  [/^composer\.json$/, (t) => { const j = json(t); return named('composer', [...keys(j?.require), ...keys(j?.['require-dev'])].filter((n) => n.includes('/'))); }],
];

export const isManifest = (name: string) => READERS.some(([p]) => p.test(name));

export function readDependencies(files: ProjectFile[]): Dependency[] {
  const seen = new Set<string>();
  return files.flatMap(({ name, text }) => READERS.find(([p]) => p.test(name))?.[1](text) ?? [])
    .filter((d) => { const key = `${d.ecosystem}:${d.name}`; return !seen.has(key) && seen.add(key); });
}

const SKIPPED = new Set(['node_modules', 'vendor', 'bin', 'obj', 'dist', 'build', 'target', 'out', 'packages']);

export interface ScanLimits { graphFileBytes: number; graphScanDepth: number; graphScanFolders: number; graphScanFiles: number }

// The project folder and the folders under it, level by level down to a depth so the shallow manifests come first; dependency, build and hidden folders are skipped.
export function projectFiles(root: string, wanted: (name: string) => boolean, limits: ScanLimits): ProjectFile[] {
  const out: ProjectFile[] = [];
  let queue: string[] = [root];
  let folders = 0;
  for (let depth = 0; queue.length && depth <= limits.graphScanDepth; depth++) {
    const next: string[] = [];
    for (const dir of queue) {
      if (folders++ >= limits.graphScanFolders) break;
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { continue; }
      for (const e of entries) {
        if (e.isDirectory() && !e.name.startsWith('.') && !SKIPPED.has(e.name)) next.push(path.join(dir, e.name));
        if (!e.isFile() || !wanted(e.name) || out.length >= limits.graphScanFiles) continue;
        const file = path.join(dir, e.name);
        try { if (fs.statSync(file).size <= limits.graphFileBytes) out.push({ name: e.name, rel: path.relative(root, file).split(path.sep).join('/'), text: fs.readFileSync(file, 'utf8') }); } catch { /* unreadable */ }
      }
    }
    queue = next;
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}
