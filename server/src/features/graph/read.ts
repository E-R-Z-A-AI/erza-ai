import { clip } from '../../shared/text.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../shared/untrusted.ts';
import type { GraphRepository, Scope } from './repository.ts';
import { projectNode, type EdgeKind, type GraphEdge, type GraphNode, type NodeKind } from './types.ts';

export interface ReadLimits { graphToolLimit: number; graphOverviewProjects: number; graphPathMaxDepth: number; personalLineChars: number }
export class NodeOutOfView extends Error {}
export class NodeMissing extends Error {}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const when = (at: string | null) => (at ? `Extracted ${at.slice(0, 16).replace('T', ' ')}.` : 'Nothing extracted yet.');
const inView = (n: GraphNode, scope: Scope) => n.projectId === null || !scope || scope.includes(n.projectId);

// What the graph tools say, read inside one scope: a project session's own project and the shared nodes, or the
// projects the personal space may see. Replies are plain text, capped, with a marker when cut and the extraction time.
export class GraphReader {
  private readonly repo: () => Promise<GraphRepository>;
  private readonly limits: ReadLimits;

  constructor(repo: () => Promise<GraphRepository>, limits: ReadLimits) { this.repo = repo; this.limits = limits; }

  // A model's words reach an agent fenced as data; code-made labels are names ERZA read from the project.
  private node(n: GraphNode, byModel = n.attrs.model === true): string {
    const label = byModel ? fenceUntrusted(oneLine(n.label), 'a model', this.limits.personalLineChars) : clip(oneLine(n.label), this.limits.personalLineChars);
    return `${n.id} · ${n.kind} · ${label}`;
  }

  private async reply(lines: string[], scope: Scope, cut: boolean): Promise<string> {
    const marker = cut ? `[more: cut at ${this.limits.graphToolLimit}; narrow it]` : '';
    return withUntrustedNotice([...lines, marker, when(await (await this.repo()).lastExtracted(scope))].filter(Boolean).join('\n'));
  }

  private async visible(id: string, scope: Scope): Promise<GraphNode> {
    const found = await (await this.repo()).node(id);
    if (!found) throw new NodeMissing(`No node ${id} in the graph.`);
    if (!inView(found, scope)) throw new NodeOutOfView('That node belongs to another project; this session may not read it.');
    return found;
  }

  async find(query: string, scope: Scope, kind?: NodeKind): Promise<string> {
    const { graphToolLimit: limit } = this.limits;
    const found = await (await this.repo()).find(query, limit + 1, scope, kind);
    return this.reply(found.length ? found.slice(0, limit).map((n) => `- ${this.node(n)}`) : ['No node matches.'], scope, found.length > limit);
  }

  async neighbours(id: string, scope: Scope, kind?: EdgeKind): Promise<string> {
    const { graphToolLimit: limit } = this.limits;
    await this.visible(id, scope);
    const found = await (await this.repo()).neighbours(id, limit + 1, scope, kind);
    const line = ({ node, edge }: { node: GraphNode; edge: GraphEdge }) => {
      const byModel = edge.source === 'model';
      const how = byModel ? ` (uncertain: a model's guess, confidence ${edge.conf}; not a fact)` : edge.source === 'code' ? '' : ` (${edge.source}, ${edge.conf})`;
      return `- ${edge.kind} ${edge.src === id ? '->' : '<-'} ${this.node(node, node.attrs.model === true || (byModel && node.kind !== 'project'))}${how}`;
    };
    return this.reply(found.length ? found.slice(0, limit).map(line) : ['No links.'], scope, found.length > limit);
  }

  async path(from: string, to: string, scope: Scope): Promise<string> {
    const repo = await this.repo();
    await this.visible(from, scope);
    await this.visible(to, scope);
    const before = new Map<string, string>([[from, '']]);
    let frontier = [from];
    for (let depth = 0; depth < this.limits.graphPathMaxDepth && frontier.length && !before.has(to); depth++) {
      const next: string[] = [];
      for (const step of await repo.reach(frontier, scope)) if (!before.has(step.to)) { before.set(step.to, step.from); next.push(step.to); }
      frontier = next;
    }
    if (!before.has(to)) return this.reply([`No path within ${this.limits.graphPathMaxDepth} steps.`], scope, false);
    const ids: string[] = [];
    for (let at: string = to; at; at = before.get(at)!) ids.unshift(at);
    const nodes = new Map((await repo.nodes(ids)).map((n) => [n.id, n]));
    return this.reply(ids.map((id, i) => `${i + 1}. ${nodes.has(id) ? this.node(nodes.get(id)!) : id}`), scope, false);
  }

  // Lines naming the projects and what they share, or null while nothing has been extracted for them.
  async portfolio(projects: { id: string; name: string }[]): Promise<string[] | null> {
    const repo = await this.repo();
    const ids = projects.map((p) => p.id);
    if (!ids.length || !(await repo.lastExtracted(ids))) return null;
    const uses = await repo.uses();
    const { graphOverviewProjects: shown } = this.limits;
    const lines = projects.slice(0, shown).map((p) => {
      const u = uses.get(p.id) ?? {};
      const counts = [u.uses_lib && `${u.uses_lib} libraries`, u.uses_service && `${u.uses_service} services`, u.needs_env && `${u.needs_env} settings`].filter(Boolean).join(', ');
      return `- ${clip(oneLine(p.name), this.limits.personalLineChars)} (${projectNode(p.id)})${counts ? `: ${counts}` : ''}`;
    });
    const more = projects.length - lines.length;
    const shared = await repo.shared(ids, shown);
    return [...lines, ...(more > 0 ? [`- and ${more} more (graph_find, kind project)`] : []), ...(shared.length ? [`Shared by several: ${shared.map((s) => `${clip(oneLine(s.label), this.limits.personalLineChars)} (${s.projects})`).join(', ')}`] : [])];
  }

  async overview(projectId: string | null, scope: Scope, projects: { id: string; name: string }[]): Promise<string> {
    if (projectId) return this.neighbours(projectNode(projectId), scope);
    const lines = await this.portfolio(projects);
    return this.reply(lines ?? ['Nothing extracted yet.'], scope, false);
  }
}
