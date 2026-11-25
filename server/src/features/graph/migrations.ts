import type { Migration } from '../../shared/infrastructure/database/index.ts';

// origin: which builder wrote the row (code extraction or a session), so one rebuild never removes the other's rows.
export const GRAPH_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-graph',
    up: `CREATE TABLE graph_node (id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL, project_id TEXT, origin TEXT NOT NULL, owner_id TEXT NOT NULL, visibility TEXT NOT NULL, attrs JSONB NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE graph_edge (src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, conf REAL NOT NULL, project_id TEXT, origin TEXT NOT NULL, PRIMARY KEY (src, dst, kind));
CREATE INDEX graph_edge_dst ON graph_edge (dst, kind);
CREATE INDEX graph_node_project ON graph_node (project_id, kind);
CREATE TABLE graph_project (project_id TEXT PRIMARY KEY, hash TEXT NOT NULL, extracted_at TEXT NOT NULL);`,
  },
];
