import fs from 'node:fs';
import path from 'node:path';
import type { DiscoverResponse, ProjectCandidate } from '../../../../contracts/api.ts';
import { canonicalFolder, projectId } from './registry.ts';

const MARKERS: [RegExp, boolean][] = [
  [/^package\.json$/, true], [/\.(csproj|sln)$/, true], [/^pyproject\.toml$/, true], [/^Cargo\.toml$/, true], [/^go\.mod$/, true], [/^pubspec\.yaml$/, true], [/^pom\.xml$/, true], [/^AGENTS\.md$/i, false],
];

export interface DiscoverLimits { depth: number; limit: number; roots: number }

function candidateOf(dir: string, entries: fs.Dirent[]): ProjectCandidate | null {
  const name = path.basename(dir);
  if (entries.some((e) => e.name === '.git')) return { path: dir, name, kind: 'software', marker: '.git' };
  for (const e of entries) {
    if (!e.isFile()) continue;
    const marker = MARKERS.find(([re]) => re.test(e.name));
    if (marker) return { path: dir, name, kind: marker[1] ? 'software' : 'general', marker: e.name };
  }
  return null;
}

// Git repositories and folders with a project file inside the chosen folders, not yet registered. A project is not
// searched inside; hidden folders, node_modules and links are not entered.
export function discoverProjects(inputs: string[], registered: Set<string>, limits: DiscoverLimits): DiscoverResponse {
  const candidates: ProjectCandidate[] = [];
  const skippedRoots: string[] = [];
  const seen = new Set<string>();
  let truncated = false;
  const visit = (dir: string, depth: number): void => {
    if (truncated || seen.has(dir)) return;
    seen.add(dir);
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const found = candidateOf(dir, entries);
    if (found) {
      if (!registered.has(projectId(dir))) {
        if (candidates.length >= limits.limit) { truncated = true; return; }
        candidates.push(found);
      }
      return;
    }
    if (depth >= limits.depth) return;
    for (const e of entries) if (e.isDirectory() && !/^[.$]/.test(e.name) && e.name !== 'node_modules') visit(path.join(dir, e.name), depth + 1);
  };
  for (const input of inputs.slice(0, limits.roots)) {
    try { visit(canonicalFolder(input), 0); } catch { skippedRoots.push(String(input)); }
  }
  return { candidates, truncated, skippedRoots };
}
