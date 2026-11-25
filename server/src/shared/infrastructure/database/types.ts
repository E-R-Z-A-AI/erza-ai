// One SQL dialect (Postgres) whether the structured store is PGlite in the data folder or a Postgres server.
export interface Database {
  readonly provider: 'pglite' | 'postgres';
  query<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number }>;
  // Several statements with no parameters, such as a migration.
  exec(sql: string): Promise<void>;
  transaction<T>(work: (tx: Database) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// Frozen once released: a changed `up` fails the next start by its content hash.
export interface Migration { id: string; up: string }

// search and vector stay on SQLite FTS5 and LanceDB for now; only structured is routed through this port today.
export type StoreKind = 'structured';
