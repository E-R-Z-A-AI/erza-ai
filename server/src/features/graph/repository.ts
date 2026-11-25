import { migrate, type Database, type DatabaseProviders } from '../../shared/infrastructure/database/index.ts';
import { GRAPH_MIGRATIONS } from './migrations.ts';
import { MODEL_LINK_KINDS, projectNode, USER_NODE, type GraphEdge, type GraphNode, type ModelLinkKind, type NodeKind, type Subgraph } from './types.ts';

type Origin = 'code' | 'session' | 'model' | 'memory';
const OWNER = 'owner';
const GLOBAL_KINDS = ['library', 'service'];

// The projects whose own nodes a reader may see besides the shared ones; null is every project.
export type Scope = readonly string[] | null;
function scopeSql(column: string, params: unknown[], scope: Scope): string {
  if (!scope) return '';
  params.push(scope);
  return `(${column} IS NULL OR ${column} = ANY($${params.length}::text[]))`;
}

// Person rows from the retired people feature stay on disk unread: no read returns them or walks through them.
const SHOWN_NODE = (n: string) => `${n}origin <> 'person'`;
const SHOWN_EDGE = "e.origin <> 'person' AND e.src NOT LIKE 'person:%' AND e.dst NOT LIKE 'person:%'";

interface NodeRow { id: string; kind: NodeKind; label: string; project_id: string | null; attrs: unknown }
const toNode = (r: NodeRow): GraphNode => ({ id: r.id, kind: r.kind, label: r.label, projectId: r.project_id, attrs: (typeof r.attrs === 'string' ? JSON.parse(r.attrs) : r.attrs) as Record<string, unknown> });

// The graph's rows. A project's code rows are replaced whole, and only when what they were built from changed.
export class GraphRepository {
  private readonly db: Database;

  private constructor(db: Database) { this.db = db; }

  static async open(databases: DatabaseProviders): Promise<GraphRepository> {
    const db = await databases.store('structured');
    await migrate(db, 'graph', GRAPH_MIGRATIONS);
    return new GraphRepository(db);
  }

  private async writeNodes(tx: Database, nodes: GraphNode[], origin: Origin, now: string): Promise<number> {
    let written = 0;
    for (const n of nodes) {
      // A shared node (a library, a service) belongs to no project: the first project to name it creates it.
      const sql = n.projectId === null
        ? 'INSERT INTO graph_node (id, kind, label, project_id, origin, owner_id, visibility, attrs, updated_at) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING'
        : 'INSERT INTO graph_node (id, kind, label, project_id, origin, owner_id, visibility, attrs, updated_at) VALUES ($1, $2, $3, $9, $4, $5, $6, $7, $8) ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, attrs = EXCLUDED.attrs, updated_at = EXCLUDED.updated_at';
      const params = [n.id, n.kind, n.label, origin, OWNER, 'private', JSON.stringify(n.attrs), now, ...(n.projectId === null ? [] : [n.projectId])];
      written += (await tx.run(sql, params)).changes;
    }
    return written;
  }

  private async writeEdges(tx: Database, edges: GraphEdge[], projectId: string, origin: Origin): Promise<number> {
    let written = 0;
    for (const e of edges) {
      written += (await tx.run('INSERT INTO graph_edge (src, dst, kind, source, conf, project_id, origin) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (src, dst, kind) DO UPDATE SET source = EXCLUDED.source, conf = EXCLUDED.conf', [e.src, e.dst, e.kind, e.source, e.conf, projectId, origin])).changes;
    }
    return written;
  }

  private async pruneShared(tx: Database): Promise<number> {
    return (await tx.run(`DELETE FROM graph_node n WHERE n.project_id IS NULL AND n.kind IN (${GLOBAL_KINDS.map((k) => `'${k}'`).join(', ')}) AND NOT EXISTS (SELECT 1 FROM graph_edge e WHERE e.src = n.id OR e.dst = n.id)`)).changes;
  }

  // Rows written; 0 when the project's inputs hash is the one already stored.
  async replaceProject(projectId: string, graph: Subgraph, hash: string): Promise<number> {
    const held = (await this.db.query<{ hash: string }>('SELECT hash FROM graph_project WHERE project_id = $1', [projectId]))[0];
    if (held?.hash === hash) return 0;
    const now = new Date().toISOString();
    return this.db.transaction(async (tx) => {
      let written = (await tx.run("DELETE FROM graph_edge WHERE project_id = $1 AND origin = 'code'", [projectId])).changes;
      written += (await tx.run("DELETE FROM graph_node WHERE project_id = $1 AND origin = 'code'", [projectId])).changes;
      written += await this.writeNodes(tx, [{ id: USER_NODE, kind: 'user', label: 'You', projectId: null, attrs: {} }], 'code', now);
      written += await this.writeNodes(tx, graph.nodes, 'code', now);
      written += await this.writeEdges(tx, graph.edges, projectId, 'code');
      written += await this.pruneShared(tx);
      await tx.run('INSERT INTO graph_project (project_id, hash, extracted_at) VALUES ($1, $2, $3) ON CONFLICT (project_id) DO UPDATE SET hash = EXCLUDED.hash, extracted_at = EXCLUDED.extracted_at', [projectId, hash, now]);
      return written;
    });
  }

  async putSession(projectId: string, graph: Subgraph): Promise<void> {
    const session = graph.nodes.find((n) => n.kind === 'session');
    if (!session) return;
    await this.db.transaction(async (tx) => {
      await tx.run('DELETE FROM graph_edge WHERE src = $1', [session.id]);
      await this.writeNodes(tx, graph.nodes, 'session', new Date().toISOString());
      await this.writeEdges(tx, graph.edges, projectId, 'session');
    });
  }

  // attrs.model marks the label as a model's words, so every reader fences it.
  async putModelSummary(projectId: string, label: string, conf: number): Promise<void> {
    const id = `summary:${projectId}`;
    await this.db.transaction(async (tx) => {
      await this.writeNodes(tx, [{ id, kind: 'memory', label, projectId, attrs: { model: true } }], 'model', new Date().toISOString());
      await this.writeEdges(tx, [{ src: projectNode(projectId), dst: id, kind: 'meaning', source: 'model', conf }], projectId, 'model');
    });
  }

  // One node per project and day, linked from the project; days before keepFrom are removed.
  async putSessionDigest(projectId: string, day: string, label: string, conf: number, keepFrom: string): Promise<void> {
    const prefix = `sessions:${projectId}:`;
    await this.db.transaction(async (tx) => {
      await tx.run("DELETE FROM graph_edge WHERE project_id = $1 AND origin = 'model' AND dst LIKE $2 || '%' AND dst < $3", [projectId, prefix, prefix + keepFrom]);
      await tx.run("DELETE FROM graph_node WHERE project_id = $1 AND origin = 'model' AND id LIKE $2 || '%' AND id < $3", [projectId, prefix, prefix + keepFrom]);
      await this.writeNodes(tx, [{ id: prefix + day, kind: 'memory', label, projectId, attrs: { model: true, day } }], 'model', new Date().toISOString());
      await this.writeEdges(tx, [{ src: projectNode(projectId), dst: prefix + day, kind: 'meaning', source: 'model', conf }], projectId, 'model');
    });
  }

  // Replaces the links a model guessed from this project to others; the label of each end stays the project's own.
  async putModelLinks(projectId: string, links: { to: string; kind: ModelLinkKind; conf: number }[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.run("DELETE FROM graph_edge WHERE project_id = $1 AND origin = 'model' AND kind = ANY($2::text[])", [projectId, [...MODEL_LINK_KINDS]]);
      await this.writeEdges(tx, links.map((l) => ({ src: projectNode(projectId), dst: projectNode(l.to), kind: l.kind, source: 'model' as const, conf: l.conf })), projectId, 'model');
    });
  }

  // Memory rows are replaced whole; each edge keeps the project id of its memory node, so a removed project takes its own.
  async replaceMemory(graph: Subgraph): Promise<void> {
    const projectOf = new Map(graph.nodes.map((n) => [n.id, n.projectId]));
    await this.db.transaction(async (tx) => {
      await tx.run("DELETE FROM graph_edge WHERE origin = 'memory'");
      await tx.run("DELETE FROM graph_node WHERE origin = 'memory'");
      const now = new Date().toISOString();
      await this.writeNodes(tx, graph.nodes, 'memory', now);
      for (const e of graph.edges) await this.writeEdges(tx, [e], projectOf.get(e.src) ?? projectOf.get(e.dst) ?? '', 'memory');
    });
  }

  async removeProject(projectId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.run('DELETE FROM graph_edge WHERE project_id = $1 OR src = $2 OR dst = $2', [projectId, projectNode(projectId)]);
      await tx.run('DELETE FROM graph_node WHERE project_id = $1', [projectId]);
      await tx.run('DELETE FROM graph_project WHERE project_id = $1', [projectId]);
      await this.pruneShared(tx);
    });
  }

  async extractedAt(projectId: string): Promise<string | null> {
    return (await this.db.query<{ extracted_at: string }>('SELECT extracted_at FROM graph_project WHERE project_id = $1', [projectId]))[0]?.extracted_at ?? null;
  }

  async node(id: string): Promise<GraphNode | null> {
    const row = (await this.db.query<NodeRow>(`SELECT id, kind, label, project_id, attrs FROM graph_node WHERE id = $1 AND ${SHOWN_NODE('')}`, [id]))[0];
    return row ? toNode(row) : null;
  }

  async nodes(ids: string[]): Promise<GraphNode[]> {
    if (!ids.length) return [];
    return (await this.db.query<NodeRow>(`SELECT id, kind, label, project_id, attrs FROM graph_node WHERE id = ANY($1::text[]) AND ${SHOWN_NODE('')}`, [ids])).map(toNode);
  }

  // Case-insensitive part of a label, so Arabic and mixed names are found without a stemmer.
  async find(query: string, limit: number, scope: Scope, kind?: NodeKind): Promise<GraphNode[]> {
    const params: unknown[] = [query, limit];
    const where = [scopeSql('project_id', params, scope), kind ? (params.push(kind), `kind = $${params.length}`) : ''].filter(Boolean).map((w) => ` AND ${w}`).join('');
    const rows = await this.db.query<NodeRow>(`SELECT id, kind, label, project_id, attrs FROM graph_node WHERE lower(label) LIKE '%' || lower($1) || '%' AND ${SHOWN_NODE('')}${where} ORDER BY length(label), id LIMIT $2`, params);
    return rows.map(toNode);
  }

  async neighbours(id: string, limit: number, scope: Scope, kind?: GraphEdge['kind']): Promise<{ node: GraphNode; edge: GraphEdge }[]> {
    const params: unknown[] = [id, limit];
    const where = [scopeSql('n.project_id', params, scope), kind ? (params.push(kind), `e.kind = $${params.length}`) : ''].filter(Boolean).map((w) => ` AND ${w}`).join('');
    const rows = await this.db.query<NodeRow & { src: string; dst: string; ekind: GraphEdge['kind']; source: GraphEdge['source']; conf: number }>(
      `SELECT n.id, n.kind, n.label, n.project_id, n.attrs, e.src, e.dst, e.kind AS ekind, e.source, e.conf FROM graph_edge e JOIN graph_node n ON n.id = CASE WHEN e.src = $1 THEN e.dst ELSE e.src END WHERE (e.src = $1 OR e.dst = $1) AND ${SHOWN_EDGE} AND ${SHOWN_NODE('n.')}${where} ORDER BY e.kind, n.label, n.id LIMIT $2`, params);
    return rows.map((r) => ({ node: toNode(r), edge: { src: r.src, dst: r.dst, kind: r.ekind, source: r.source, conf: Number(r.conf) } }));
  }

  // Ids one step from any of the given nodes, both ends inside the scope. A model's guess is not a step.
  async reach(ids: string[], scope: Scope): Promise<{ from: string; to: string }[]> {
    const params: unknown[] = [ids];
    const near = scopeSql('n.project_id', params, scope);
    const rows = await this.db.query<{ src: string; dst: string }>(
      `SELECT DISTINCT e.src, e.dst FROM graph_edge e JOIN graph_node n ON n.id = CASE WHEN e.src = ANY($1::text[]) THEN e.dst ELSE e.src END WHERE (e.src = ANY($1::text[]) OR e.dst = ANY($1::text[])) AND n.kind <> 'user' AND e.source <> 'model' AND ${SHOWN_EDGE} AND ${SHOWN_NODE('n.')}${near ? ` AND ${near}` : ''}`, params);
    return rows.map((r) => (ids.includes(r.src) ? { from: r.src, to: r.dst } : { from: r.dst, to: r.src }));
  }

  // The newest extraction among the given projects, or among all when the scope is open.
  async lastExtracted(projectIds: readonly string[] | null): Promise<string | null> {
    const rows = projectIds
      ? await this.db.query<{ at: string | null }>('SELECT max(extracted_at) AS at FROM graph_project WHERE project_id = ANY($1::text[])', [projectIds])
      : await this.db.query<{ at: string | null }>('SELECT max(extracted_at) AS at FROM graph_project');
    return rows[0]?.at ?? null;
  }

  // Per project: how many libraries, services and settings it uses.
  async uses(): Promise<Map<string, Record<string, number>>> {
    const rows = await this.db.query<{ project_id: string; kind: string; n: number }>(`SELECT e.project_id, e.kind, count(*)::int AS n FROM graph_edge e WHERE e.kind IN ('uses_lib', 'uses_service', 'needs_env') AND e.project_id IS NOT NULL AND ${SHOWN_EDGE} GROUP BY e.project_id, e.kind`);
    const out = new Map<string, Record<string, number>>();
    for (const r of rows) out.set(r.project_id, { ...out.get(r.project_id), [r.kind]: r.n });
    return out;
  }

  // The libraries and services two or more of the given projects share, most shared first.
  async shared(projectIds: readonly string[], limit: number): Promise<{ id: string; label: string; projects: number }[]> {
    return this.db.query<{ id: string; label: string; projects: number }>(
      `SELECT n.id, n.label, count(DISTINCT e.project_id)::int AS projects FROM graph_edge e JOIN graph_node n ON n.id = e.dst WHERE e.kind IN ('uses_lib', 'uses_service') AND e.project_id = ANY($1::text[]) AND ${SHOWN_EDGE} AND ${SHOWN_NODE('n.')} GROUP BY n.id, n.label HAVING count(DISTINCT e.project_id) > 1 ORDER BY projects DESC, n.label LIMIT $2`, [projectIds, limit]);
  }

  // Every library, service and settings name each of the given projects uses.
  async usesOf(projectIds: readonly string[]): Promise<{ projectId: string; id: string; kind: NodeKind; label: string }[]> {
    const rows = await this.db.query<{ project_id: string; id: string; kind: NodeKind; label: string }>(
      `SELECT e.project_id, n.id, n.kind, n.label FROM graph_edge e JOIN graph_node n ON n.id = e.dst WHERE e.kind IN ('uses_lib', 'uses_service', 'needs_env') AND e.project_id = ANY($1::text[]) AND ${SHOWN_EDGE} AND ${SHOWN_NODE('n.')}`, [projectIds]);
    return rows.map((r) => ({ projectId: r.project_id, id: r.id, kind: r.kind, label: r.label }));
  }

  async counts(projectId: string): Promise<{ nodes: number; edges: number }> {
    const nodes = (await this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM graph_node WHERE project_id = $1', [projectId]))[0].n;
    const edges = (await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM graph_edge e WHERE (e.project_id = $1 OR e.src = $2 OR e.dst = $2) AND ${SHOWN_EDGE}`, [projectId, projectNode(projectId)]))[0].n;
    return { nodes, edges };
  }
}
