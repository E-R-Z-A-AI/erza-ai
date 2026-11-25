import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';

export const BROWSER_SAVED_MIGRATIONS: readonly Migration[] = [{
  id: '001-browser-saved',
  up: `CREATE TABLE browser_profile (profile_id TEXT PRIMARY KEY, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, project_id TEXT, name TEXT NOT NULL, authority_domains TEXT NOT NULL DEFAULT '[]', key_id TEXT NOT NULL, state_bytes BIGINT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE UNIQUE INDEX browser_profile_name ON browser_profile (project_id, name);
CREATE TABLE browser_signin (signin_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, label TEXT NOT NULL, origin TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
CREATE UNIQUE INDEX browser_signin_label ON browser_signin (project_id, label);
CREATE TABLE browser_site (project_id TEXT NOT NULL, domain TEXT NOT NULL, decision TEXT NOT NULL, by_whom TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (project_id, domain));`,
}];

export interface ProfileRow { id: string; projectId: string; name: string; authority: string[]; keyId: string; bytes: number; createdAt: string; lastUsedAt: string; expiresAt: string }
export interface SignInRow { id: string; projectId: string; label: string; origin: string; createdAt: string; lastUsedAt: string | null }
export interface SiteRow { domain: string; decision: 'allow' | 'never'; by: string; at: string }

type RawProfile = { profile_id: string; project_id: string; name: string; authority_domains: string; key_id: string; state_bytes: string | number; created_at: string; last_used_at: string; expires_at: string };
const profile = (r: RawProfile): ProfileRow => ({ id: r.profile_id, projectId: r.project_id, name: r.name, authority: JSON.parse(r.authority_domains) as string[], keyId: r.key_id, bytes: Number(r.state_bytes), createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at });
const PROFILE_COLUMNS = 'profile_id, project_id, name, authority_domains, key_id, state_bytes, created_at, last_used_at, expires_at';

// The rows of saved profiles, saved sign-ins and site rules; what they protect lives sealed elsewhere.
export class SavedRows {
  private ready: Promise<Database> | null = null;
  private readonly databases: DatabaseProviders;

  constructor(databases: DatabaseProviders) { this.databases = databases; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'browser-saved', BROWSER_SAVED_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async profiles(projectId?: string): Promise<ProfileRow[]> {
    const rows = await (await this.db()).query<RawProfile>(`SELECT ${PROFILE_COLUMNS} FROM browser_profile${projectId ? ' WHERE project_id = $1' : ''} ORDER BY name`, projectId ? [projectId] : []);
    return rows.map(profile);
  }

  async profile(id: string): Promise<ProfileRow | null> {
    const [r] = await (await this.db()).query<RawProfile>(`SELECT ${PROFILE_COLUMNS} FROM browser_profile WHERE profile_id = $1`, [id]);
    return r ? profile(r) : null;
  }

  async addProfile(p: ProfileRow): Promise<void> {
    await (await this.db()).run(`INSERT INTO browser_profile (${PROFILE_COLUMNS}, scope_kind, scope_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'project', $2)`, [p.id, p.projectId, p.name, JSON.stringify(p.authority), p.keyId, p.bytes, p.createdAt, p.lastUsedAt, p.expiresAt]);
  }

  async savedProfile(id: string, f: { authority: string[]; bytes: number; lastUsedAt: string; expiresAt: string }): Promise<void> {
    await (await this.db()).run('UPDATE browser_profile SET authority_domains = $2, state_bytes = $3, last_used_at = $4, expires_at = $5 WHERE profile_id = $1', [id, JSON.stringify(f.authority), f.bytes, f.lastUsedAt, f.expiresAt]);
  }

  async removeProfile(id: string): Promise<void> { await (await this.db()).run('DELETE FROM browser_profile WHERE profile_id = $1', [id]); }

  async signIns(projectId: string): Promise<SignInRow[]> {
    const rows = await (await this.db()).query<{ signin_id: string; project_id: string; label: string; origin: string; created_at: string; last_used_at: string | null }>('SELECT signin_id, project_id, label, origin, created_at, last_used_at FROM browser_signin WHERE project_id = $1 ORDER BY label', [projectId]);
    return rows.map((r) => ({ id: r.signin_id, projectId: r.project_id, label: r.label, origin: r.origin, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
  }

  async addSignIn(s: SignInRow): Promise<void> {
    await (await this.db()).run('INSERT INTO browser_signin (signin_id, project_id, label, origin, created_at) VALUES ($1, $2, $3, $4, $5)', [s.id, s.projectId, s.label, s.origin, s.createdAt]);
  }

  async usedSignIn(id: string, at: string): Promise<void> { await (await this.db()).run('UPDATE browser_signin SET last_used_at = $2 WHERE signin_id = $1', [id, at]); }

  async removeSignIn(id: string): Promise<void> { await (await this.db()).run('DELETE FROM browser_signin WHERE signin_id = $1', [id]); }

  async sites(projectId: string): Promise<SiteRow[]> {
    return (await this.db()).query<SiteRow>('SELECT domain, decision, by_whom AS "by", at FROM browser_site WHERE project_id = $1 ORDER BY domain', [projectId]);
  }

  async setSite(projectId: string, s: SiteRow): Promise<void> {
    await (await this.db()).run('INSERT INTO browser_site (project_id, domain, decision, by_whom, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (project_id, domain) DO UPDATE SET decision = $3, by_whom = $4, at = $5', [projectId, s.domain, s.decision, s.by, s.at]);
  }

  async removeSite(projectId: string, domain: string): Promise<boolean> {
    return (await (await this.db()).run('DELETE FROM browser_site WHERE project_id = $1 AND domain = $2', [projectId, domain])).changes > 0;
  }
}
