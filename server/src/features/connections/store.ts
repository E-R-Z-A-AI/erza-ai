import { HttpError } from '../../shared/http.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { PERSONAL_SCOPE, type SecretVault } from '../access/index.ts';

export type AuthKind = 'oauth2' | 'api_key' | 'bearer' | 'basic' | 'aws_sigv4' | 'none';
export interface ConnectionRecord {
  id: string; service: string; name: string; auth: AuthKind; settings: Record<string, string>;
  scopes: string[]; createdAt: string; reconnect: string | null; expiresAt: number | null; hasRefresh: boolean; hasSigningSecret: boolean; hasVerifyToken?: boolean;
}
export interface Credentials { key?: string; token?: string; username?: string; password?: string; signingSecret?: string; verifyToken?: string; access?: string; refresh?: string; expiresAt?: number }
export interface AppCredentials { clientId: string; clientSecret?: string }
export interface PollState { cursor?: string; seen: string[] }

const FILE = 'connections.json';
interface Saved { connections: Record<string, ConnectionRecord>; polls: Record<string, PollState> }

const credsKey = (id: string) => `connection.${id}`;
const appKey = (service: string) => `connection-app.${service}`;

export class ConnectionStore {
  private readonly store: Store;
  private readonly vault: SecretVault;

  constructor(store: Store, vault: SecretVault) { this.store = store; this.vault = vault; }

  private read(): Saved {
    const saved = this.store.readJsonOrAside<Partial<Saved>>(FILE, {}, (v) => isRecord(v) && (v.connections === undefined || isRecord(v.connections)));
    return { connections: saved.connections ?? {}, polls: saved.polls ?? {} };
  }
  private write(s: Saved): void { this.store.writeJson(FILE, s); }

  list(): ConnectionRecord[] { return Object.values(this.read().connections); }
  get(id: string): ConnectionRecord | undefined { return this.read().connections[id]; }

  idFor(service: string): string {
    const taken = this.read().connections;
    for (let n = 1; ; n++) { const id = n === 1 ? service : `${service}-${n}`; if (!taken[id]) return id; }
  }

  save(rec: ConnectionRecord): void { const s = this.read(); s.connections[rec.id] = rec; this.write(s); }
  patch(id: string, patch: Partial<ConnectionRecord>): ConnectionRecord {
    const s = this.read();
    const found = s.connections[id];
    if (!found) throw new HttpError('There is no such connection.', 404);
    s.connections[id] = { ...found, ...patch };
    this.write(s);
    return s.connections[id];
  }
  remove(id: string): void {
    const s = this.read();
    delete s.connections[id];
    for (const k of Object.keys(s.polls)) if (k.startsWith(`${id}:`)) delete s.polls[k];
    this.write(s);
    this.vault.remove(credsKey(id), PERSONAL_SCOPE);
  }

  async available(): Promise<void> {
    if (!(await this.vault.available())) throw new HttpError('This computer has no vault to keep the keys in; set ACC_VAULT_PASSPHRASE.', 409, 'no-vault');
  }

  async credentials(id: string): Promise<Credentials> {
    const raw = await this.vault.resolve(credsKey(id), PERSONAL_SCOPE);
    try { return raw ? (JSON.parse(raw) as Credentials) : {}; } catch { return {}; }
  }
  async setCredentials(id: string, c: Credentials): Promise<void> { await this.available(); await this.vault.put(credsKey(id), JSON.stringify(c), PERSONAL_SCOPE); }

  appSet(service: string): boolean { return this.vault.has(appKey(service), PERSONAL_SCOPE); }
  async app(service: string): Promise<AppCredentials | null> {
    const raw = await this.vault.resolve(appKey(service), PERSONAL_SCOPE);
    try { return raw ? (JSON.parse(raw) as AppCredentials) : null; } catch { return null; }
  }
  async setApp(service: string, a: AppCredentials): Promise<void> { await this.available(); await this.vault.put(appKey(service), JSON.stringify(a), PERSONAL_SCOPE); }
  dropApp(service: string): void { this.vault.remove(appKey(service), PERSONAL_SCOPE); }

  poll(key: string): PollState | undefined { return this.read().polls[key]; }
  setPoll(key: string, p: PollState): void { const s = this.read(); s.polls[key] = p; this.write(s); }
}
