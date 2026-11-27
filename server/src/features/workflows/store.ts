import { createHash, randomUUID } from 'node:crypto';
import type { DraftManifestResponse, HeldVersion, ManifestDiff, ManifestView, PermissionManifest, PublishApproval } from '../../../../contracts/permissions.ts';
import type { CanvasLayout, ValidationIssue, WorkflowClient, WorkflowDefinition, WorkflowDraft, WorkflowPin, WorkflowScopeKind, WorkflowSummary, WorkflowTeam, WorkflowVersion } from '../../../../contracts/workflows.ts';
import type { Scope } from '../access/index.ts';
import { HttpError } from '../../shared/http.ts';
import { jsonText, migrate, retryOnUniqueViolation, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';
import type { ExpressionLanguage } from './expression/port.ts';
import type { Refs } from './agent/refs.ts';
import { validateWorkflow } from './validate.ts';
import { canonical } from './canonical.ts';
import { Manifests } from './permissions/service.ts';
import { heldVersions } from './permissions/held.ts';
import { manifestHash } from './permissions/store.ts';
import { PERMISSION_MIGRATIONS } from './permissions/migrations.ts';

export const WORKFLOW_MIGRATIONS: readonly Migration[] = [
  {
    id: '001-workflows',
    up: `CREATE TABLE workflow (id TEXT PRIMARY KEY, name TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, owner_id TEXT NOT NULL, visibility TEXT NOT NULL, published_version_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE workflow_draft (workflow_id TEXT PRIMARY KEY REFERENCES workflow (id) ON DELETE CASCADE, revision INTEGER NOT NULL, definition JSONB NOT NULL, layout JSONB NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE workflow_version (id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflow (id) ON DELETE CASCADE, number INTEGER NOT NULL, content_hash TEXT NOT NULL, definition JSONB NOT NULL, pins JSONB NOT NULL, published_at TEXT NOT NULL, published_by TEXT NOT NULL, UNIQUE (workflow_id, number));
CREATE RULE workflow_version_insert_only AS ON UPDATE TO workflow_version DO INSTEAD NOTHING;`,
  },
  { id: '002-workflow-clients', up: 'CREATE TABLE workflow_client (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);' },
  {
    id: '003-workflow-client-names-unique',
    up: `UPDATE workflow SET scope_id = k.keep FROM (SELECT c.id, (SELECT min(d.id) FROM workflow_client d WHERE lower(d.name) = lower(c.name)) AS keep FROM workflow_client c) k WHERE workflow.scope_kind = 'client' AND workflow.scope_id = k.id AND k.keep <> k.id;
DELETE FROM workflow_client c WHERE c.id <> (SELECT min(d.id) FROM workflow_client d WHERE lower(d.name) = lower(c.name));
CREATE UNIQUE INDEX workflow_client_name ON workflow_client (lower(name));`,
  },
  { id: '004-workflow-active', up: 'ALTER TABLE workflow ADD COLUMN active BOOLEAN NOT NULL DEFAULT TRUE;' },
  { id: '005-agent-kits', up: 'CREATE TABLE agent_kit (id TEXT PRIMARY KEY, name TEXT NOT NULL, tools JSONB NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);' },
];

export const SYSTEM_SCOPE = { kind: 'system', id: 'erza' } as const satisfies { kind: WorkflowScopeKind; id: string };

// Keys sorted at every level, so the same definition always hashes the same.
export const definitionHash = (definition: unknown): string => createHash('sha256').update(canonical(definition)).digest('hex');

export { canonical };

const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;
const STARTER: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'end', toPort: 'in' }],
};

interface WorkflowRow { client_name?: string | null; team?: WorkflowSummary['team'] | null; project_id?: string | null; id: string; name: string; scope_kind: WorkflowScopeKind; scope_id: string; owner_id: string; visibility: WorkflowSummary['visibility']; published_version_id: string | null; active?: boolean; updated_at: string }
interface VersionRow { id: string; workflow_id: string; number: number; content_hash: string; definition: unknown; pins: unknown; published_at: string; published_by: string }
const summary = (r: WorkflowRow): WorkflowSummary => ({ id: r.id, name: r.name, scope: { kind: r.scope_kind, id: r.scope_id }, ...(r.client_name ? { clientName: r.client_name } : {}), ownerId: r.owner_id, visibility: r.visibility, publishedVersionId: r.published_version_id, active: r.active !== false, updatedAt: r.updated_at, ...(r.team ? { team: r.team } : {}), ...(r.project_id ? { projectId: r.project_id } : {}) });
const version = (r: VersionRow): WorkflowVersion => ({ id: r.id, workflowId: r.workflow_id, number: Number(r.number), contentHash: r.content_hash, definition: json(r.definition), pins: json(r.pins), publishedAt: r.published_at, publishedBy: r.published_by });

interface Deps {
  databases: DatabaseProviders;
  lang: ExpressionLanguage;
  nameChars: number;
  errorsShown?: number;
  published: (workflowId: string, versionId: string) => void;
  refs?: Refs;
  manifests?: Manifests;
}

function publishRefusal(errors: ValidationIssue[], shown = errors.length): string {
  const named = errors.slice(0, shown).map((e) => e.message.replace(/[.\s]+$/, '')).join('; ');
  const more = errors.length - shown;
  return `The draft has ${errors.length} error${errors.length === 1 ? '' : 's'}: ${named}${more > 0 ? `; and ${more} more` : ''}. Fix ${errors.length === 1 ? 'it' : 'them'} before publishing.`;
}

// Drafts may be invalid and change; versions are checked, hashed and never change. A run uses a version, never a draft.
export class WorkflowStore {
  private readonly deps: Deps;
  private ready: Promise<Database> | null = null;
  private rev = 0;

  readonly manifests: Manifests;

  // Moves whenever a published version, an on/off switch or a workflow itself changes, so readers of that can keep what they found until it does.
  get revision(): number { return this.rev; }

  constructor(deps: Deps) { this.deps = deps; this.manifests = deps.manifests ?? new Manifests(); }

  private db(): Promise<Database> {
    this.ready ??= this.deps.databases.store('structured').then(async (db) => { await migrate(db, 'workflows', WORKFLOW_MIGRATIONS); await migrate(db, 'workflow-permissions', PERMISSION_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  private name(raw: unknown): string {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > this.deps.nameChars) throw new HttpError(`name: 1 to ${this.deps.nameChars} characters.`);
    return name;
  }

  // projectId: only workflows that name this project or none.
  async list(projectId?: string): Promise<WorkflowSummary[]> {
    if (!this.deps.databases.exists()) return [];
    const joined = projectId ? "JOIN workflow_draft d ON d.workflow_id = w.id AND (d.definition->'settings'->>'projectId' IS NULL OR d.definition->'settings'->>'projectId' = $1)" : '';
    return (await (await this.db()).query<WorkflowRow>(`SELECT w.*, c.name AS client_name, (SELECT t.definition->'settings'->>'team' FROM workflow_draft t WHERE t.workflow_id = w.id) AS team, (SELECT t.definition->'settings'->>'projectId' FROM workflow_draft t WHERE t.workflow_id = w.id) AS project_id FROM workflow w LEFT JOIN workflow_client c ON w.scope_kind = 'client' AND c.id = w.scope_id ${joined} ORDER BY w.updated_at DESC`, projectId ? [projectId] : [])).map(summary);
  }

  async teams(): Promise<WorkflowTeam[]> {
    if (!this.deps.databases.exists()) return [];
    const rows = await (await this.db()).query<WorkflowRow & { definition: unknown }>("SELECT w.*, d.definition FROM workflow w JOIN workflow_draft d ON d.workflow_id = w.id WHERE d.definition->'settings'->>'team' IS NOT NULL ORDER BY w.updated_at DESC");
    return rows.map((r) => {
      const def = json<WorkflowDefinition>(r.definition);
      const personaIds = [...new Set(def.nodes.filter((n) => n.type === 'agent.persona' || n.type === 'agent.dispatch').flatMap((n) => { const c = n.config as { personaId: string; members?: { personaId: string }[] }; return [c.personaId, ...(c.members ?? []).map((m) => m.personaId)]; }))];
      return { id: r.id, name: r.name, pattern: def.settings!.team!, personaIds, projectId: def.settings!.projectId ?? null, published: r.published_version_id !== null, active: r.active !== false, updatedAt: r.updated_at };
    });
  }

  async clients(): Promise<WorkflowClient[]> {
    if (!this.deps.databases.exists()) return [];
    // A client whose last workflow was deleted is not offered again.
    return (await this.db()).query<WorkflowClient>("SELECT c.id, c.name FROM workflow_client c WHERE EXISTS (SELECT 1 FROM workflow w WHERE w.scope_kind = 'client' AND w.scope_id = c.id) ORDER BY c.name");
  }

  async createClient(rawName: unknown): Promise<WorkflowClient> {
    const name = this.name(rawName);
    const db = await this.db();
    return retryOnUniqueViolation(async () => {
      const held = (await db.query<WorkflowClient>('SELECT id, name FROM workflow_client WHERE lower(name) = lower($1)', [name]))[0];
      if (held) return held;
      const client = { id: randomUUID(), name };
      await db.run('INSERT INTO workflow_client (id, name, created_at) VALUES ($1, $2, $3)', [client.id, name, new Date().toISOString()]);
      return client;
    });
  }

  async requireClient(id: unknown): Promise<WorkflowClient> {
    const found = typeof id === 'string' ? (await (await this.db()).query<WorkflowClient>('SELECT id, name FROM workflow_client WHERE id = $1', [id]))[0] : undefined;
    if (!found) throw new HttpError('clientId: the client this workflow belongs to. Pick one or create it by name.');
    return found;
  }

  async create(rawName: unknown, scope: { kind: WorkflowScopeKind; id: string }, ownerId: string): Promise<{ workflow: WorkflowSummary; draft: WorkflowDraft }> {
    const name = this.name(rawName);
    const db = await this.db();
    const id = randomUUID();
    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO workflow (id, name, scope_kind, scope_id, owner_id, visibility, published_version_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $7)', [id, name, scope.kind, scope.id, ownerId, 'private', now]);
      await tx.run('INSERT INTO workflow_draft (workflow_id, revision, definition, layout, updated_at) VALUES ($1, 1, $2, $3, $4)', [id, JSON.stringify(STARTER), JSON.stringify({ nodes: {} }), now]);
    });
    return this.get(id);
  }

  async get(id: string): Promise<{ workflow: WorkflowSummary; draft: WorkflowDraft }> {
    if (!this.deps.databases.exists()) throw new HttpError('No such workflow.', 404);
    const db = await this.db();
    const row = (await db.query<WorkflowRow>("SELECT w.*, c.name AS client_name FROM workflow w LEFT JOIN workflow_client c ON w.scope_kind = 'client' AND c.id = w.scope_id WHERE w.id = $1", [id]))[0];
    if (!row) throw new HttpError('No such workflow.', 404);
    const d = (await db.query<{ revision: number; definition: unknown; layout: unknown; updated_at: string }>('SELECT revision, definition, layout, updated_at FROM workflow_draft WHERE workflow_id = $1', [id]))[0];
    if (!d) throw new HttpError('No such workflow.', 404);
    return { workflow: summary(row), draft: { workflowId: id, revision: Number(d.revision), definition: json(d.definition), layout: json<CanvasLayout>(d.layout), updatedAt: d.updated_at } };
  }

  validate(definition: unknown): ValidationIssue[] { return this.check(definition).issues; }

  check(definition: unknown): ReturnType<typeof validateWorkflow> { return validateWorkflow(definition, this.deps.lang, this.deps.refs); }

  // A save names the revision it read; if someone saved since, nothing is overwritten.
  async saveDraft(id: string, revision: unknown, definition: unknown, layout: unknown): Promise<{ workflow: WorkflowSummary; draft: WorkflowDraft }> {
    if (!Number.isInteger(revision)) throw new HttpError('revision: the draft revision this save is based on.');
    if (definition === undefined) throw new HttpError('definition: the workflow to save.');
    const db = await this.db();
    const now = new Date().toISOString();
    const { changes } = await db.run('UPDATE workflow_draft SET revision = revision + 1, definition = $3, layout = $4, updated_at = $5 WHERE workflow_id = $1 AND revision = $2', [id, revision, jsonText(definition), jsonText(layout ?? { nodes: {} }), now]);
    if (!changes) {
      await this.get(id);
      throw new HttpError('This draft was saved by someone else since you opened it. Reload it, then make your change again.', 409);
    }
    await db.run('UPDATE workflow SET updated_at = $2 WHERE id = $1', [id, now]);
    return this.get(id);
  }

  // Errors refuse the publish; warnings do not. The same definition again returns the version it already is. A version that reaches more than the last approved one is stored and waits for approval.
  async publish(id: string, by: string, pins: WorkflowPin[] = [], expectedHash?: string, shippedByErza = false): Promise<{ version: WorkflowVersion; issues: ValidationIssue[]; manifest: PermissionManifest; manifestHash: string; diff: ManifestDiff; approval: PublishApproval }> {
    const { draft, workflow } = await this.get(id);
    const { issues, definition } = validateWorkflow(draft.definition, this.deps.lang, this.deps.refs);
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length || !definition) throw Object.assign(new HttpError(errors.length ? publishRefusal(errors, this.deps.errorsShown) : 'The draft could not be read as a workflow.', 409, 'workflow-invalid'), { issues: errors });
    const db = await this.db();
    const hash = definitionHash(definition);
    if (expectedHash !== undefined && hash !== expectedHash) throw new HttpError('The draft changed while the tests ran. Publish again to test the new draft.', 409, 'workflow-changed');
    const computed = await this.manifests.compute(definition);
    if (!shippedByErza && workflow.scope.kind !== 'system') await this.manifests.refuse(definition, computed, workflow.scope as Scope);
    const result = await db.transaction(async (tx) => {
      // Two publishes at once would both read the same latest number; the row lock makes the second wait for the first.
      await tx.query('SELECT id FROM workflow WHERE id = $1 FOR UPDATE', [id]);
      const latest = (await tx.query<VersionRow>('SELECT * FROM workflow_version WHERE workflow_id = $1 ORDER BY number DESC LIMIT 1', [id]))[0];
      const v: VersionRow = latest?.content_hash === hash ? latest : {
        id: randomUUID(), workflow_id: id, number: (latest ? Number(latest.number) : 0) + 1, content_hash: hash,
        definition, pins, published_at: new Date().toISOString(), published_by: by,
      };
      if (v !== latest) await tx.run('INSERT INTO workflow_version (id, workflow_id, number, content_hash, definition, pins, published_at, published_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [v.id, id, v.number, hash, jsonText(definition), jsonText(pins), v.published_at, by]);
      const settled = await this.manifests.settle(tx, { workflowId: id, versionId: v.id, manifest: computed, by, system: shippedByErza || workflow.scope.kind === 'system' });
      if (settled.granted) await tx.run('UPDATE workflow SET published_version_id = $2, updated_at = $3 WHERE id = $1', [id, v.id, new Date().toISOString()]);
      return { v: version(v), settled };
    });
    result.settled.announce();
    this.rev++;
    if (result.settled.granted) this.deps.published(id, result.v.id);
    const { manifest, hash: manifestHash, diff, granted } = result.settled;
    return { version: result.v, issues, manifest, manifestHash, diff, approval: granted ? 'granted' : 'required' };
  }

  async approveVersion(id: string, versionId: string, manifestHash: unknown, by: string, threeWayOff = false): Promise<WorkflowSummary> {
    if (typeof manifestHash !== 'string') throw new HttpError('manifestHash: the hash of the manifest you were shown.');
    const target = await this.version(id, versionId);
    const db = await this.db();
    await db.transaction((tx) => this.manifests.approve(tx, { workflowId: id, version: target, hash: manifestHash, by, threeWayOff }));
    await db.run('UPDATE workflow SET published_version_id = $2, updated_at = $3 WHERE id = $1', [id, versionId, new Date().toISOString()]);
    this.rev++;
    this.deps.published(id, versionId);
    return (await this.get(id)).workflow;
  }

  async heldVersions(workflowId?: string): Promise<HeldVersion[]> {
    return heldVersions(await this.db(), this.manifests, workflowId);
  }

  async manifestOfVersion(id: string, versionId: string): Promise<ManifestView> {
    const target = await this.version(id, versionId);
    const { workflow } = await this.get(id);
    return this.manifests.view(await this.db(), { workflowId: id, version: target, live: workflow.publishedVersionId === versionId });
  }

  async manifestOfDraft(id: string): Promise<DraftManifestResponse> {
    const { definition } = validateWorkflow((await this.get(id)).draft.definition, this.deps.lang, this.deps.refs);
    if (!definition) throw new HttpError('The draft could not be read as a workflow.', 409, 'workflow-invalid');
    const manifest = await this.manifests.compute(definition);
    return { manifest, hash: manifestHash(manifest), diff: await this.manifests.diffAgainstBaseline(await this.db(), id, manifest) };
  }

  async versions(id: string): Promise<Omit<WorkflowVersion, 'definition'>[]> {
    await this.get(id);
    return (await (await this.db()).query<VersionRow>('SELECT * FROM workflow_version WHERE workflow_id = $1 ORDER BY number DESC', [id])).map((r) => { const { definition: _d, ...rest } = version(r); return rest; });
  }

  async version(id: string, versionId: string): Promise<WorkflowVersion> {
    const row = (await (await this.db()).query<VersionRow>('SELECT * FROM workflow_version WHERE workflow_id = $1 AND id = $2', [id, versionId]))[0];
    if (!row) throw new HttpError('No such version of this workflow.', 404);
    return version(row);
  }

  // Rollback moves the pointer back; the versions themselves stay as they were. A version that was never approved needs approval first.
  async rollback(id: string, versionId: string): Promise<WorkflowSummary> {
    const target = await this.version(id, versionId);
    await this.manifests.requireApproved(await this.db(), { workflowId: id, version: target });
    await (await this.db()).run('UPDATE workflow SET published_version_id = $2, updated_at = $3 WHERE id = $1', [id, versionId, new Date().toISOString()]);
    this.rev++;
    this.deps.published(id, versionId);
    return (await this.get(id)).workflow;
  }

  private async insertPublished(tx: Database, id: string, versionId: string, name: string, scope: { kind: WorkflowScopeKind; id: string }, ownerId: string, checked: WorkflowDefinition, manifest: PermissionManifest): Promise<boolean> {
    const now = new Date().toISOString();
    const hash = definitionHash(checked);
    const { changes } = await tx.run('INSERT INTO workflow (id, name, scope_kind, scope_id, owner_id, visibility, published_version_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) ON CONFLICT (id) DO NOTHING', [id, name, scope.kind, scope.id, ownerId, 'private', versionId, now]);
    if (!changes) return false;
    await tx.run('INSERT INTO workflow_draft (workflow_id, revision, definition, layout, updated_at) VALUES ($1, 1, $2, $3, $4)', [id, jsonText(checked), JSON.stringify({ nodes: {} }), now]);
    await tx.run('INSERT INTO workflow_version (id, workflow_id, number, content_hash, definition, pins, published_at, published_by) VALUES ($1, $2, 1, $3, $4, $5, $6, $7)', [versionId, id, hash, jsonText(checked), '[]', now, ownerId]);
    (await this.manifests.settle(tx, { workflowId: id, versionId, manifest, by: 'app:system', system: true })).announce();
    return true;
  }

  // The workflow with this id, published as this definition: made once whoever asks first, and republished only if its definition changed.
  async ensurePublished(id: string, rawName: unknown, scope: { kind: WorkflowScopeKind; id: string }, ownerId: string, definition: WorkflowDefinition): Promise<string> {
    const name = this.name(rawName);
    const { issues, definition: checked } = validateWorkflow(definition, this.deps.lang);
    if (!checked || issues.some((i) => i.level === 'error')) throw new HttpError('The workflow does not validate.', 422);
    const manifest = await this.manifests.compute(checked);
    const made = await (await this.db()).transaction((tx) => this.insertPublished(tx, id, randomUUID(), name, scope, ownerId, checked, manifest));
    this.rev++;
    if (made) return id;
    await (await this.db()).run('UPDATE workflow SET scope_kind = $2, scope_id = $3 WHERE id = $1 AND (scope_kind <> $2 OR scope_id <> $3)', [id, scope.kind, scope.id]);
    const { workflow, draft } = await this.get(id);
    if (workflow.publishedVersionId && canonical((await this.version(id, workflow.publishedVersionId)).definition) === canonical(checked)) return id;
    await this.saveDraft(id, draft.revision, checked, draft.layout);
    await this.publish(id, `person:${ownerId}`, [], undefined, true);
    return id;
  }

  // An imported workflow arrives as a draft, never published or live; the rows it made are returned so a receipt can remove exactly them.
  async adopt(rawName: unknown, scope: { kind: WorkflowScopeKind; id: string }, ownerId: string, definition: WorkflowDefinition): Promise<{ workflowId: string; created: { kind: 'workflow' | 'workflow-draft'; id: string }[] }> {
    const name = this.name(rawName);
    const { issues, definition: checked } = validateWorkflow(definition, this.deps.lang);
    if (!checked || issues.some((i) => i.level === 'error')) throw new HttpError('The workflow in this export does not validate.', 422);
    const { workflow } = await this.createFrom(name, scope, ownerId, checked);
    return { workflowId: workflow.id, created: [{ kind: 'workflow', id: workflow.id }, { kind: 'workflow-draft', id: workflow.id }] };
  }

  async createFrom(rawName: unknown, scope: { kind: WorkflowScopeKind; id: string }, ownerId: string, definition: WorkflowDefinition, layout?: CanvasLayout): Promise<{ workflow: WorkflowSummary; draft: WorkflowDraft }> {
    const created = await this.create(rawName, scope, ownerId);
    return this.saveDraft(created.workflow.id, created.draft.revision, definition, layout ?? created.draft.layout);
  }

  // Off: webhooks and schedules stop starting runs; the versions stay as they are.
  async setActive(id: string, active: boolean): Promise<WorkflowSummary> {
    const { workflow } = await this.get(id);
    if (active && !workflow.publishedVersionId) throw new HttpError('This workflow has no published version to switch on; publish it first.', 409);
    await (await this.db()).run('UPDATE workflow SET active = $2, updated_at = $3 WHERE id = $1', [id, active, new Date().toISOString()]);
    this.rev++;
    return (await this.get(id)).workflow;
  }

  async remove(id: string, alsoIn: (tx: Database) => Promise<void>): Promise<void> {
    await this.get(id);
    await (await this.db()).transaction(async (tx) => {
      await alsoIn(tx);
      if (!(await tx.run('DELETE FROM workflow WHERE id = $1', [id])).changes) throw new HttpError('No such workflow.', 404);
    });
    this.rev++;
  }

  async drop(created: { kind: string; id: string }[]): Promise<void> {
    const db = await this.db();
    const table = { 'workflow-version': ['workflow_version', 'id'], 'workflow-draft': ['workflow_draft', 'workflow_id'], workflow: ['workflow', 'id'] } as const;
    await db.transaction(async (tx) => {
      for (const kind of ['workflow-version', 'workflow-draft', 'workflow'] as const) {
        const [t, col] = table[kind];
        for (const row of created.filter((c) => c.kind === kind)) await tx.run(`DELETE FROM ${t} WHERE ${col} = $1`, [row.id]);
      }
    });
    this.rev++;
  }
}
