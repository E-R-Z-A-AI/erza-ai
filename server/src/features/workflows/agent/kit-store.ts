import { randomUUID } from 'node:crypto';
import { KitToolsSchema, type KitSummary } from '../../../../../contracts/workflow-agent.ts';
import { HttpError } from '../../../shared/http.ts';
import { migrate, type Database, type DatabaseProviders } from '../../../shared/infrastructure/database/index.ts';
import { WORKFLOW_MIGRATIONS } from '../store.ts';

interface Row { id: string; name: string; tools: unknown; updated_at: string }
const kit = (r: Row): KitSummary => ({ id: r.id, name: r.name, tools: (typeof r.tools === 'string' ? JSON.parse(r.tools) : r.tools) as KitSummary['tools'], updatedAt: r.updated_at });

export interface KitStoreDeps { databases: DatabaseProviders; nameChars: number; maxTools: number }

// Named tool sets kept once and referenced by id from any agent; changing a kit changes every agent that uses it on its next run.
export class KitStore {
  private readonly d: KitStoreDeps;
  private ready: Promise<Database> | null = null;

  constructor(deps: KitStoreDeps) { this.d = deps; }

  private db(): Promise<Database> {
    this.ready ??= this.d.databases.store('structured').then(async (db) => { await migrate(db, 'workflows', WORKFLOW_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private name(raw: unknown): string {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > this.d.nameChars) throw new HttpError(`name: 1 to ${this.d.nameChars} characters.`);
    return name;
  }

  private tools(raw: unknown): KitSummary['tools'] {
    const parsed = KitToolsSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(`tools: ${parsed.error.issues[0]?.message ?? 'a list of tools'}${parsed.error.issues[0]?.path.length ? ` (at ${parsed.error.issues[0].path.join('.')})` : ''}.`);
    if (parsed.data.length > this.d.maxTools) throw new HttpError(`tools: at most ${this.d.maxTools} in one kit (ACC_WORKFLOW_KIT_MAX_TOOLS).`);
    const ids = new Set(parsed.data.map((t) => t.id));
    if (ids.size !== parsed.data.length) throw new HttpError('tools: each tool needs its own id.');
    return parsed.data;
  }

  async list(): Promise<KitSummary[]> {
    if (!this.d.databases.exists()) return [];
    return (await (await this.db()).query<Row>('SELECT * FROM agent_kit ORDER BY name')).map(kit);
  }

  async get(id: string): Promise<KitSummary | null> {
    if (!this.d.databases.exists()) return null;
    const row = (await (await this.db()).query<Row>('SELECT * FROM agent_kit WHERE id = $1', [id]))[0];
    return row ? kit(row) : null;
  }

  async create(name: unknown, tools: unknown): Promise<KitSummary> {
    const row = { id: randomUUID(), name: this.name(name), tools: this.tools(tools), now: new Date().toISOString() };
    await (await this.db()).run('INSERT INTO agent_kit (id, name, tools, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)', [row.id, row.name, JSON.stringify(row.tools), row.now]);
    return (await this.get(row.id))!;
  }

  async update(id: string, patch: { name?: unknown; tools?: unknown }): Promise<KitSummary> {
    const held = await this.get(id);
    if (!held) throw new HttpError('No such tool kit.', 404);
    const name = patch.name === undefined ? held.name : this.name(patch.name);
    const tools = patch.tools === undefined ? held.tools : this.tools(patch.tools);
    await (await this.db()).run('UPDATE agent_kit SET name = $2, tools = $3, updated_at = $4 WHERE id = $1', [id, name, JSON.stringify(tools), new Date().toISOString()]);
    return (await this.get(id))!;
  }

  async remove(id: string): Promise<void> {
    const { changes } = await (await this.db()).run('DELETE FROM agent_kit WHERE id = $1', [id]);
    if (!changes) throw new HttpError('No such tool kit.', 404);
  }
}
