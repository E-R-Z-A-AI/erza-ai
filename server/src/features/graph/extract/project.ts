import fs from 'node:fs';
import path from 'node:path';
import { clip } from '../../../shared/text.ts';
import { listField, splitFrontmatter } from '../../../shared/markdown.ts';
import { contractFiles } from '../../tasks/index.ts';
import { PERSONAL_SPACE, projectNode, USER_NODE, type GraphEdge, type GraphNode, type Subgraph } from '../types.ts';
import { composeServices, envNames, isComposeFile, isEnvExample } from './compose.ts';
import { isManifest, projectFiles, readDependencies } from './manifests.ts';

export interface ExtractLimits { graphFileBytes: number; graphScanDepth: number; graphScanFolders: number; graphScanFiles: number; graphHarnessFiles: number }
export interface ProjectRef { id: string; name: string; path: string }

const code = (src: string, dst: string, kind: GraphEdge['kind']): GraphEdge => ({ src, dst, kind, source: 'code', conf: 1 });
const titleOf = (text: string) => /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;

function markdownFiles(dir: string, max: number): { file: string; text: string }[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && !n.startsWith('_') && n !== 'README.md').sort().slice(0, max); } catch { return []; }
  return names.flatMap((name) => { try { return [{ file: name, text: fs.readFileSync(path.join(dir, name), 'utf8') }]; } catch { return []; } });
}

// What the code says about a project: its libraries, services, settings names, specs and decisions. Deterministic,
// so the same files always give the same subgraph and the same hash.
export function extractProject(project: ProjectRef, limits: ExtractLimits): { graph: Subgraph; inputs: string } {
  const p = projectNode(project.id);
  const nodes: GraphNode[] = [{ id: p, kind: 'project', label: project.name, projectId: project.id, attrs: {} }];
  const edges: GraphEdge[] = [code(USER_NODE, p, 'owns')];
  const files = projectFiles(project.path, (n) => isManifest(n) || isComposeFile(n) || isEnvExample(n), limits);

  for (const d of readDependencies(files.filter((f) => isManifest(f.name)))) {
    const id = `lib:${d.ecosystem}:${d.name}`;
    nodes.push({ id, kind: 'library', label: d.name, projectId: null, attrs: { ecosystem: d.ecosystem } });
    edges.push(code(p, id, 'uses_lib'));
  }
  for (const name of new Set(files.filter((f) => isComposeFile(f.name)).flatMap((f) => composeServices(f.text)))) {
    nodes.push({ id: `service:${name}`, kind: 'service', label: name, projectId: null, attrs: {} });
    edges.push(code(p, `service:${name}`, 'uses_service'));
  }
  for (const name of new Set(files.filter((f) => isEnvExample(f.name)).flatMap((f) => envNames(f.text)))) {
    const id = `env:${project.id}:${name}`;
    nodes.push({ id, kind: 'env', label: name, projectId: project.id, attrs: {} });
    edges.push(code(p, id, 'needs_env'));
  }

  const specs = markdownFiles(path.join(project.path, '.agents', 'specs'), limits.graphHarnessFiles);
  const specIds = new Map<string, string>();
  for (const s of specs) {
    const number = /^(\d+)-/.exec(s.file)?.[1];
    const id = `spec:${project.id}:${s.file.replace(/\.md$/, '')}`;
    if (number) specIds.set(number, id);
    nodes.push({ id, kind: 'spec', label: titleOf(s.text) ?? s.file, projectId: project.id, attrs: { file: `.agents/specs/${s.file}` } });
    edges.push(code(id, p, 'in_project'));
  }
  const decisions = markdownFiles(path.join(project.path, '.agents', 'decisions'), limits.graphHarnessFiles);
  for (const d of decisions) {
    const id = `decision:${project.id}:${d.file.replace(/\.md$/, '')}`;
    nodes.push({ id, kind: 'decision', label: titleOf(d.text) ?? d.file, projectId: project.id, attrs: { file: `.agents/decisions/${d.file}` } });
    edges.push(code(id, p, 'in_project'));
    for (const n of (/\*\*Spec:\*\*\s*([\d,\s]+)/.exec(d.text)?.[1] ?? '').split(/[,\s]+/).filter(Boolean)) {
      const spec = specIds.get(n.padStart(2, '0'));
      if (spec) edges.push(code(id, spec, 'decides'));
    }
  }

  // A task's title only, never its body; reads_first naming a spec or decision links them.
  const records = new Map<string, string>([...specs.map((s): [string, string] => [`.agents/specs/${s.file}`, `spec:${project.id}:${s.file.replace(/\.md$/, '')}`]), ...decisions.map((d): [string, string] => [`.agents/decisions/${d.file}`, `decision:${project.id}:${d.file.replace(/\.md$/, '')}`])]);
  for (const file of contractFiles(project.path).slice(0, limits.graphHarnessFiles)) {
    let text: string;
    try { text = fs.readFileSync(file, 'utf8').slice(0, limits.graphFileBytes); } catch { continue; }
    const { fields } = splitFrontmatter(text);
    const folder = path.relative(project.path, path.dirname(file)).split(path.sep).join('/');
    const id = `task:${project.id}:${folder.replace(/^\.agents\/tasks\//, '')}`;
    nodes.push({ id, kind: 'task', label: fields.title?.trim() || fields.id || folder, projectId: project.id, attrs: { file: `${folder}/CONTRACT.md`, ...(fields.state ? { state: fields.state } : {}) } });
    edges.push(code(id, p, 'in_project'));
    for (const ref of listField(fields.reads_first)) { const target = records.get(ref.split('#')[0].trim()); if (target) edges.push(code(id, target, 'links')); }
  }

  const unique = new Map(nodes.map((n) => [n.id, n]));
  const graph = { nodes: [...unique.values()].sort((a, b) => a.id.localeCompare(b.id)), edges: [...new Map(edges.map((e) => [`${e.src}|${e.dst}|${e.kind}`, e])).values()].sort((a, b) => `${a.src}|${a.dst}|${a.kind}`.localeCompare(`${b.src}|${b.dst}|${b.kind}`)) };
  return { graph, inputs: JSON.stringify(graph) };
}

export interface MemoryRef { id: string; kind: string; text: string; projectId: string | null }

// Current memory entries as short titles, never their text: a project's under that project, a personal one under the
// personal space, which only the personal space's scope includes.
export function extractMemory(entries: MemoryRef[], titleChars: number): Subgraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const e of [...entries].sort((a, b) => a.id.localeCompare(b.id))) {
    const id = `memory:${e.id}`;
    const title = clip((e.text.split('\n').find((l) => l.trim()) ?? '').replace(/\s+/g, ' ').trim(), titleChars);
    nodes.push({ id, kind: 'memory', label: title, projectId: e.projectId ?? PERSONAL_SPACE, attrs: { kind: e.kind } });
    edges.push(e.projectId ? code(id, projectNode(e.projectId), 'in_project') : code(USER_NODE, id, 'owns'));
  }
  return { nodes, edges };
}

// A finished session: which project it ran in and the files it wrote.
export function extractSession(s: { id: string; projectId: string; title: string; at: string }, written: string[]): Subgraph {
  const id = `session:${s.id}`;
  const files = [...new Set(written)].sort();
  return {
    nodes: [{ id, kind: 'session', label: s.title, projectId: s.projectId, attrs: { at: s.at } }, ...files.map((f) => ({ id: `file:${s.projectId}:${f}`, kind: 'file' as const, label: f, projectId: s.projectId, attrs: {} }))],
    edges: [code(id, projectNode(s.projectId), 'in_project'), ...files.map((f) => code(id, `file:${s.projectId}:${f}`, 'touched'))],
  };
}
